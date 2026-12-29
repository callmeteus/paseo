# Paseo Hub relationship

Hub is opt-in. A user connects one daemon to one Hub with `paseo hub connect`. The user guide is [Hub daemons](../public-docs/hub/daemons.md).

HTTP is accepted for `localhost`, `127.0.0.1`, and `[::1]`. `hub.allowHttp` also accepts HTTP for other hosts. That switch stays off until you enable it, and CLI credentials then travel in cleartext.

The web Automations page embeds the connected origin. When that origin is loopback and the page was opened on another host, such as a Tailscale address, the frame uses that host and the Hub's port. The desktop app stays on loopback. A browser does not offer to install or start Hub.

## Homolog checkout

When the daemon is on the homolog channel (`PASEO_UPDATE_CHANNEL=homolog` or `updates.channel` in `config.json`), starting a stopped local Hub fast-forwards `$PASEO_HOME/hub-app` and rebuilds if origin moved. A Hub that is already running is left alone; the next start picks up the new SHA. See [Homolog](forgejo-ci.md#homolog).

## Reaching a local Hub from another machine

An in-app Hub listens on `http://127.0.0.1:25000`, so only the machine running it can open it. Set `hub.publicOrigin` in that daemon's `config.json` to the origin other machines reach it on:

```json
{ "hub": { "publicOrigin": "http://100.66.222.98:25000" } }
```

The port stays the same, and the Hub process gets this origin as its canonical URL so its cookies and redirects match. The Hub process already listens on every interface (`PASEO_HUB_BIND`, default `0.0.0.0`). Cleartext HTTP on a non-loopback host also needs `hub.allowHttp` when something other than the app connects to it.

## Boundaries

- The daemon dials the Hub directly. The relay has no part in enrollment, dispatch or reconnects.
- A new relationship has no permissions. `hub.execute` is daemon-wide, not limited to agents that the Hub created.
- A Hub session cannot manage its own relationship or permissions.
- Conversation keys, trigger policy and execution records stay in Hub. None of them enter daemon RPCs.
- When an older host cannot continue an agent, ask for an upgrade. Never create a fresh agent silently.
- Deleting an agent does not free its creation key.
- MCP confirmations for a Hub-created agent travel to the Hub as `hub.mcp.elicitation.request`. A local owner session also holds `hub.execute`, and it keeps the question card in the chat. Only a session with `hub.execute` and without `workspace.write` forwards those confirmations.

## Compatibility

Paseo Cloud keeps its own copy of the Hub wire schemas and has no build dependency on Paseo. A wire change needs the cross-repository end-to-end run.
