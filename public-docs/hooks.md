---
title: Hooks
description: Run commands on agent events across every provider.
nav: Hooks
order: 43
category: Configuration
---

# Hooks

Paseo can run your commands when an agent starts, receives a prompt, uses a tool, or finishes a turn. One config covers every provider.

This is not a [plugin hook](/docs/plugins/hooks). Plugin hooks are TypeScript handlers inside a plugin. Session hooks are shell commands you list in a JSON file.

## Configure

Create `$PASEO_HOME/hooks.json` (usually `~/.paseo/hooks.json`):

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [{ "type": "command", "command": "echo session started" }]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "Bash|Shell",
        "hooks": [{ "type": "command", "command": "python3 ~/.paseo/hooks/bash.py" }]
      }
    ]
  }
}
```

A workspace can add more in `paseo.json` under `hooks`. Daemon hooks run first, then project hooks.

The shape is the same as Claude Code command hooks. `matcher` is a regex on the tool name. `timeout` is seconds (default 30).

## Events

| Event                | When                                |
| -------------------- | ----------------------------------- |
| `SessionStart`       | The agent session opens             |
| `SessionEnd`         | The agent session closes            |
| `UserPromptSubmit`   | A user prompt is about to run       |
| `PreToolUse`         | A tool is about to run              |
| `PostToolUse`        | A tool finished                     |
| `PostToolUseFailure` | A tool failed                       |
| `PermissionRequest`  | The agent is waiting for permission |
| `Stop`               | A turn completed or was canceled    |
| `StopFailure`        | A turn failed                       |

## Native vs observed

Claude Code sessions inject Paseo as a Claude hook. The command sees Claude's payload and can block a tool or prompt the way Claude Code hooks do.

Other providers fire the same events from Paseo's session stream. `UserPromptSubmit` can still block the prompt. `PreToolUse` cannot block a tool that already started.

Your existing Claude hooks in `~/.claude/settings.json` still run for Claude sessions. Paseo hooks are the list that works across providers.

## Command contract

The command runs in the agent's working directory. JSON arrives on stdin. Exit code 2 blocks the action when Paseo can wait. Other failures are ignored.

Useful environment variables: `PASEO_HOOK_EVENT`, `PASEO_HOOK_DELIVERY` (`native` or `observed`), `PASEO_HOOK_PROVIDER`, `PASEO_AGENT_ID`, `PASEO_AGENT_CWD`, `PASEO_WORKSPACE_ID`.
