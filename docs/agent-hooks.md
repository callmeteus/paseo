# Agent session hooks

User-configured commands that run on agent events. Distinct from [plugin hooks](../public-docs/reference/plugins.md) and [terminal agent hooks](terminal-activity.md).

## How delivery works

Harnesses that expose a hook API Paseo can control receive a **native proxy**. Paseo registers itself as a harness hook and runs the user's Paseo commands from that callback, with the harness payload on stdin. Claude Code is native: the Agent SDK `hooks` option.

Harnesses without a controllable hook API get **observed** delivery. The daemon fires the closest event from session lifecycle and the stream: open, prompt, tool call, permission, turn end, close. Observed `PreToolUse` cannot block a tool that already started. Observed `UserPromptSubmit` can still block the prompt, because it runs before `startTurn`.

Internal agents never run session hooks.

## Config

Daemon-wide file:

```
$PASEO_HOME/hooks.json
```

Project overlay: a `hooks` key in `paseo.json` at the workspace cwd. Both sources run; daemon first, then project.

The shape matches Claude Code command hooks:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [{ "type": "command", "command": "echo session started" }]
      }
    ],
    "UserPromptSubmit": [
      {
        "hooks": [{ "type": "command", "command": "python3 ~/.paseo/hooks/prompt.py" }]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "Bash|Shell",
        "hooks": [{ "type": "command", "command": "python3 ~/.paseo/hooks/bash.py", "timeout": 10 }]
      }
    ],
    "Stop": [
      {
        "hooks": [{ "type": "command", "command": "echo turn done" }]
      }
    ]
  }
}
```

`hooks.json` may omit the outer `hooks` key and use the event map at the root. `timeout` is seconds; default 30.

## Events

| Event                            | Native (Claude) | Observed                             |
| -------------------------------- | --------------- | ------------------------------------ |
| `SessionStart`                   | SDK             | Interactive open                     |
| `SessionEnd`                     | SDK             | Agent close                          |
| `UserPromptSubmit`               | SDK             | Before `startTurn`; can block        |
| `PreToolUse`                     | SDK; can block  | First running tool row; cannot block |
| `PostToolUse`                    | SDK             | Completed tool row                   |
| `PostToolUseFailure`             | SDK             | Failed tool row                      |
| `PermissionRequest`              | SDK             | Permission pending                   |
| `Stop`                           | SDK             | Turn completed or canceled           |
| `StopFailure`                    | SDK             | Turn failed                          |
| `Notification`                   | SDK             | Not observed                         |
| `SubagentStart` / `SubagentStop` | SDK             | Not observed                         |

`matcher` is a regex against the tool name for tool events. Empty matcher matches every tool.

## Command contract

The command runs in the agent's cwd with JSON on stdin. Exit 2 blocks the action when the harness waits (native, and observed `UserPromptSubmit`). Other nonzero exits are ignored so a broken hook cannot take down the session. JSON stdout may include `continue`, `decision` (`approve` / `block`), `reason`, and `hookSpecificOutput`.

Environment:

- `PASEO_HOOK_EVENT`
- `PASEO_HOOK_DELIVERY` (`native` or `observed`)
- `PASEO_HOOK_PROVIDER`
- `PASEO_AGENT_ID`
- `PASEO_AGENT_CWD`
- `PASEO_WORKSPACE_ID` when the agent has a workspace

The stdin JSON always includes `hook_event_name`, `cwd`, `session_id`, and `paseo: { agent_id, workspace_id, provider, delivery }`. Native Claude payloads keep the harness fields and add `paseo`.

## Why not install into `~/.claude/settings.json`

Paseo-managed Claude sessions already load user/project Claude settings (`settingSources`). Those native Claude hooks still run. Paseo session hooks are a second, provider-agnostic list. Injecting them through the SDK avoids editing the user's Claude config, which is the opt-in path used only by [terminal agent hooks](terminal-activity.md).
