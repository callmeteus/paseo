---
title: Hooks
description: 在每个 provider 的 agent 事件上运行命令。
nav: Hooks
order: 43
category: Configuration
---

# Hooks {#hooks}

Paseo 可以在 agent 打开、收到提示、调用工具或结束一轮时运行你的命令。一份配置覆盖所有 provider。

这不是 [plugin hook](/docs/plugins/hooks)。Plugin hook 是插件里的 TypeScript 处理函数。Session hook 是你在 JSON 文件里列出的 shell 命令。

## 配置 {#configure}

创建 `$PASEO_HOME/hooks.json`（通常是 `~/.paseo/hooks.json`）：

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

工作区可以在 `paseo.json` 的 `hooks` 键下追加。先运行 daemon 的 hooks，再运行项目的。

格式与 Claude Code 的 command hook 相同。`matcher` 是工具名上的正则。`timeout` 是秒（默认 30）。

## 事件 {#events}

| 事件                 | 时机               |
| -------------------- | ------------------ |
| `SessionStart`       | Agent session 打开 |
| `SessionEnd`         | Agent session 关闭 |
| `UserPromptSubmit`   | 即将运行用户提示   |
| `PreToolUse`         | 即将运行工具       |
| `PostToolUse`        | 工具完成           |
| `PostToolUseFailure` | 工具失败           |
| `PermissionRequest`  | Agent 在等待权限   |
| `Stop`               | 一轮完成或被取消   |
| `StopFailure`        | 一轮失败           |

## Native 与 observed {#native-vs-observed}

Claude Code session 把 Paseo 注入为 Claude hook。命令能看到 Claude 的 payload，并可以像 Claude Code hook 一样拦截工具或提示。

其他 provider 从 Paseo 的 session 流触发同样的事件。`UserPromptSubmit` 仍可拦截提示。`PreToolUse` 无法拦截已经开始的工具。

`~/.claude/settings.json` 里已有的 Claude hook 对 Claude session 仍然有效。Paseo hooks 是跨 provider 的那一份列表。

## 命令约定 {#command-contract}

命令在 agent 的工作目录运行。stdin 是 JSON。退出码 2 在 Paseo 能等待时拦截操作。其他失败会被忽略。

常用环境变量：`PASEO_HOOK_EVENT`、`PASEO_HOOK_DELIVERY`（`native` 或 `observed`）、`PASEO_HOOK_PROVIDER`、`PASEO_AGENT_ID`、`PASEO_AGENT_CWD`、`PASEO_WORKSPACE_ID`。
