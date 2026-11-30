import { describe, expect, test } from "vitest";
import { observedHookFromStreamEvent } from "./observed.js";

describe("observedHookFromStreamEvent", () => {
  test("maps a running tool call to PreToolUse", () => {
    expect(
      observedHookFromStreamEvent({
        type: "timeline",
        provider: "codex",
        item: {
          type: "tool_call",
          callId: "call-1",
          name: "Bash",
          status: "running",
          error: null,
          detail: { type: "shell", command: "ls" },
        },
      }),
    ).toEqual({
      event: "PreToolUse",
      matchValue: "Bash",
      extra: {
        tool_name: "Bash",
        tool_use_id: "call-1",
        tool_input: { type: "shell", command: "ls" },
      },
    });
  });

  test("maps turn failure to StopFailure", () => {
    expect(
      observedHookFromStreamEvent({
        type: "turn_failed",
        provider: "pi",
        error: "boom",
        code: "provider_error",
      }),
    ).toEqual({
      event: "StopFailure",
      extra: { error: "boom", code: "provider_error" },
    });
  });

  test("ignores assistant text", () => {
    expect(
      observedHookFromStreamEvent({
        type: "timeline",
        provider: "pi",
        item: { type: "assistant_message", text: "hi" },
      }),
    ).toBeNull();
  });
});
