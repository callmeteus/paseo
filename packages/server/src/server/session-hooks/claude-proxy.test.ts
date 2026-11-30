import { describe, expect, test } from "vitest";
import { buildClaudeSessionHookProxy, toClaudeHookOutput } from "./claude-proxy.js";

describe("toClaudeHookOutput", () => {
  test("returns empty when the hook did nothing", () => {
    expect(toClaudeHookOutput({ continue: true })).toEqual({});
  });

  test("forwards a block decision", () => {
    expect(
      toClaudeHookOutput({
        continue: false,
        decision: "block",
        reason: "denied",
      }),
    ).toMatchObject({
      continue: false,
      decision: "block",
      reason: "denied",
    });
  });
});

describe("buildClaudeSessionHookProxy", () => {
  test("registers a callback per session hook event", async () => {
    const events: string[] = [];
    const hooks = buildClaudeSessionHookProxy({
      sessionHooks: {
        async runNative(input) {
          events.push(input.event);
          return { continue: true };
        },
      },
      agentId: "agent-1",
      workspaceId: "ws-1",
      cwd: "/repo",
    });
    expect(Object.keys(hooks).sort()).toContain("PreToolUse");
    const callback = hooks.PreToolUse?.[0]?.hooks[0];
    await callback?.({ hook_event_name: "PreToolUse", tool_name: "Bash" }, "tool-1", {
      signal: new AbortController().signal,
    });
    expect(events).toEqual(["PreToolUse"]);
  });
});
