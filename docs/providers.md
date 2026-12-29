# Providers

Write new providers as [plugins](../public-docs/plugins/providers.md). The adapters under `packages/server/src/server/agent/providers/` are existing integrations.

## Core and plugin

- A plugin owns the CLI transport, session state, catalog and capabilities. It needs no core manifest entry, factory or app icon map.
- The daemon owns executable resolution and applies the configured `command` and `env`.
- Keep vendor RPCs and SDK types inside the provider. Callers never learn which adapter they got.

## Turn lifecycle

- Close every loading timeline row before the turn's terminal event. A vendor can end a turn without completing its own items.
- A provider that accepts steering must discard unread steers on interrupt, or one of them resumes the stopped turn.
- A failed steer has an unknown outcome. Surface the error. Do not interrupt or retry.
- `AgentManager` serializes option, model, thinking and mode changes. Providers add no queue of their own.
- Never dedupe the transcript by text, or invent an ID that the provider owns.

## Cancellation

Some providers cancel a whole session, not one turn. A cancel still in flight then kills the next run. Own the stop boundary inside the provider.

- Track the cancel on the session, and let it outlive the stop that issued it.
- Hold the daemon's new prompts until the cancel settles. Leave permission and question answers outside that gate, or an auto-approve deadlocks the stop.
- If the cancel fails, refuse new runs. Nothing proved that the old one stopped.

## Tool policy

Never refuse an agent because its provider cannot take the tool policy. `AgentManager` answers the permission requests. A native hint to the provider only adds approvals. Narrowing what the provider offers belongs to `providerOptions`.

With the catalog off, `speak`, Hub automation tools, the Slack reads those automations use, and the plan tools (`plan_create_update`, `plan_build`) stay registered. `disabledTools` can still hide any of those except `speak`.

## Catalog

- A draft metadata lookup must not create a provider session. It shows up as an empty session in import history.
- A catalog failure never erases or replaces the user's saved provider or model.
- The daemon resolves the global catalogue when it starts and refreshes every known target every 30 minutes. Automatic refreshes keep the last good catalogue when discovery fails. `PASEO_PROVIDER_CATALOG_REFRESH_INTERVAL_MS` overrides the interval; `0` keeps the boot warmup and disables the periodic cycle.
- When a workspace directory is not on this host and `getCatalogCacheKey` returns the same key for that workspace and for the global request, discovery runs as the global request. Spawning in the missing directory fails with `spawn <binary> ENOENT`.

## Cursor

Cursor 2026.12 answers `session/prompt` with `Invalid request: Workspace Trust Required` when the workspace has no trust marker. Paseo starts it as `cursor-agent --trust acp`. `--force` and `--yolo` stay off.

Cursor ACP loads `~/.cursor/mcp.json` and `session/new` MCP servers, but it does not load Cursor plugins. Paseo mirrors each installed plugin's MCP definition into `~/.cursor/mcp.json` before spawning Cursor. Cursor's own MCP client answers `elicitation/create` with `decline` and no card, so Paseo hands Cursor every stdio server again through `session/new`, wrapped in the elicitation shim. HTTP servers stay native because they may hold Cursor's OAuth tokens.

Cursor ACP has no system-prompt field. Paseo prepends Cursor project rules to the prompt and keeps the original text on the chat timeline. Background-task completions wrapped in `<system_notification>` are harness bookkeeping, not a user turn.

## OpenCode

Paseo installs its OpenCode tool bridge through `OPENCODE_CONFIG_CONTENT`. The same plugin attaches Cursor rules on each model request and removes a local `$ref` that does not resolve inside that tool schema. Replay `todowrite` tool parts as `todo` rows when rebuilding a timeline from history, or the checklist disappears when the daemon restarts. For an existing v2 server, see [custom-providers.md](custom-providers.md#opencode-with-an-existing-v2-server).

## Processes

Record every helper process that can outlive a session in the managed-process registry, as soon as you spawn it. Cleanup starts from those records. Never sweep by process name.

## Installation and updates

An update runs the vendor's own command. Paseo adds no release lookup, verification or rollback. An update does exactly what the same command does in a terminal.

Never run a real updater in development, because it replaces your CLI. Use fake executables.

## Fixtures

Capture Pi extension fixtures from the real extension. Record the package, version, source commit, Pi version and capture date.
