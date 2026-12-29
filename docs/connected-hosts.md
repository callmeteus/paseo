# Connected hosts

A saved host belongs to the daemon that stores it. The app's saved connections are a separate list. Capable daemons also persist sidebar project, workspace, pin, and grouped host-tab order in `$PASEO_HOME/sidebar-layout.json` and advertise `server_info.features.sidebarLayout`. The user guide is [connected hosts](../public-docs/server/connected-hosts.md).

The app keeps its own registry and mirrors saved connections another machine can reach into the daemon it bootstrapped from. Mirrored rows use an `app-registry:` source key. Loopback, unix socket, pipe, and SSH connections stay local because only the client that saved them can dial them.

## Ownership and authority

- Credentials never come back through a read API. Keep `hosts.json` private in diagnostics and backups.
- A routed call gets the caller's grants intersected with the link's current authority.
- A routed API can open a further route through a host it is connected to. Each hop intersects the caller's grants with that link's authority, carries the original `originServerId`, and appends the intermediate daemon to `hopPath`. A route that would revisit the origin or any daemon already on the path is rejected as `host_loop`; a path at the hop limit is rejected as `resource_limit`. Saving a host grants it no access back.
- A producer that registers through a routed API is namespaced as `route:<link principal>:<origin serverId>:<producer>`. A direct client cannot claim its source key.
- Trusted server plugins keep their runtime's authority. This feature does not sandbox them.

## Cluster settings and name sync

Each daemon owns two cluster flags in its mutable config:

- `cluster.announceHosts`: when on, a daemon that has an enabled link to another daemon observes that daemon's `hosts.list` and republishes the discovered hosts in its own directory as `announcedHosts`. Each entry carries the `viaServerId` it was learned through. Clients route through that daemon with a `routed` connection; no credentials leave the originating daemon. Turning the flag off removes all announced rows. The app keeps its own equivalent flag in device settings. `announceExcluded` names hosts left out of that mirror.
- `cluster.syncHostNames`: when on, renaming a connected host through `hosts.update` sends a `hosts.self.update.request` to that daemon, which updates the `hostname` it announces. A saved app label always wins. The request is guarded by `tunnel.manage` and rejected when the destination has the flag off. `syncExcluded` names hosts this device neither renames nor fills from the daemon hostname.

Older daemons and clients omit the new fields; `announcedHosts` and the `cluster` config are optional.

## Delegating agents

- Agent MCP discovers destination IDs with `list_hosts`, reads the calling daemon's own identity with `get_self`, and renames it with `set_self_label`. The self label comes from `daemon.selfLabel` when set, otherwise from the machine hostname.
- A remote operation never falls back to the local daemon.
- The caller's filesystem defaults apply only on the calling daemon.
- Remote creation and the local subscription commit separately. A failure can leave the agent created, so inspect before you retry.
- Delegation, file access, command execution, and chat search from an MCP-origin route require the destination's opt-in policy. See [remote-access.md](remote-access.md).

## Recovery

- A mutation with no response has an unknown outcome. Never replay it automatically. Only idempotent creation resumes, under its original identity.
- A host's identity is pinned at discovery. A changed destination needs explicit replacement.
- When two registrations reach the same daemon, routing uses the online accepted link (the most recent `lastOnlineAt` breaks ties). The daemon removes a stale `duplicate_host` row automatically once the owning registration is online.
- Multiplexing changes only the transport. Permission errors and recovery match a direct client.

See the [SDK reference](../public-docs/reference/sdk.md#clienthosts), [CLI reference](../public-docs/reference/cli.md), and [plugin reference](../public-docs/reference/plugins.md).
