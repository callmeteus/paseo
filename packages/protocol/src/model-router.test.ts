import { describe, expect, it } from "vitest";
import {
  isProviderCrashFailure,
  isRetryableRouterFailure,
  isSessionCorruptionFailure,
  isToolSurfaceOverflowFailure,
  normalizeRouterTargets,
  parseToolItemLimit,
  selectDistributionTarget,
  selectFallbackTarget,
  selectRouterEntryTarget,
  ModelRouterSchema,
  type ModelRouter,
} from "./model-router";

const installed = new Set(["codex", "cline", "opencode"]);

function router(overrides: Partial<ModelRouter> = {}): ModelRouter {
  return {
    id: "r1",
    name: "Fallback",
    mode: "fallback",
    targets: [
      { provider: "opencode", model: "qwen3" },
      { provider: "cline", model: null },
      { provider: "codex", model: "gpt-5" },
    ],
    ...overrides,
  };
}

describe("selectRouterEntryTarget", () => {
  it("starts a fallback router on its first target", () => {
    expect(selectRouterEntryTarget({ router: router(), cursor: 4 })?.target).toEqual({
      provider: "opencode",
      model: "qwen3",
    });
  });

  it("walks a distribution router instead of staying on the previous model", () => {
    const distributed = router({ mode: "distribution" });
    expect(selectRouterEntryTarget({ router: distributed, cursor: 0 })?.target.provider).toBe(
      "opencode",
    );
    expect(selectRouterEntryTarget({ router: distributed, cursor: 1 })?.target.provider).toBe(
      "cline",
    );
  });
});

describe("selectDistributionTarget", () => {
  it("rotates through every target and wraps around", () => {
    const selections = [0, 1, 2, 3].map((cursor) =>
      selectDistributionTarget({ router: router(), cursor, installedProviders: installed }),
    );
    expect(selections.map((entry) => entry?.target.provider)).toEqual([
      "opencode",
      "cline",
      "codex",
      "opencode",
    ]);
    expect(selections.map((entry) => entry?.cursor)).toEqual([1, 2, 3, 4]);
  });

  it("expands weights into slots", () => {
    const weighted = router({
      targets: [
        { provider: "opencode", model: "a", weight: 2 },
        { provider: "cline", model: null, weight: 1 },
      ],
    });
    const providers = [0, 1, 2, 3].map(
      (cursor) =>
        selectDistributionTarget({ router: weighted, cursor, installedProviders: installed })
          ?.target.provider,
    );
    expect(providers).toEqual(["opencode", "opencode", "cline", "opencode"]);
  });

  it("skips providers that are not installed", () => {
    const selection = selectDistributionTarget({
      router: router(),
      cursor: 0,
      installedProviders: new Set(["cline"]),
    });
    expect(selection?.target.provider).toBe("cline");
  });
});

describe("selectFallbackTarget", () => {
  it("returns the next target in order", () => {
    expect(
      selectFallbackTarget({
        router: router(),
        current: { provider: "opencode", model: "qwen3" },
        installedProviders: installed,
      }),
    ).toEqual({ provider: "cline", model: null });
  });

  it("returns null at the end of the chain", () => {
    expect(
      selectFallbackTarget({
        router: router(),
        current: { provider: "codex", model: "gpt-5" },
        installedProviders: installed,
      }),
    ).toBeNull();
  });

  it("starts from the top when the chat is outside the router", () => {
    expect(
      selectFallbackTarget({
        router: router(),
        current: { provider: "claude", model: null },
        installedProviders: installed,
      }),
    ).toEqual({ provider: "opencode", model: "qwen3" });
  });

  it("skips a failing provider when another one is still available", () => {
    const mixed = router({
      targets: [
        { provider: "opencode", model: "qwen3" },
        { provider: "opencode", model: "glm" },
        { provider: "cline", model: null },
      ],
    });
    expect(
      selectFallbackTarget({
        router: mixed,
        current: { provider: "opencode", model: "qwen3" },
        installedProviders: installed,
        skipProviders: new Set(["opencode"]),
      }),
    ).toEqual({ provider: "cline", model: null });
  });

  it("keeps the stored order when every remaining target is skipped", () => {
    const sameProvider = router({
      targets: [
        { provider: "opencode", model: "qwen3" },
        { provider: "opencode", model: "glm" },
      ],
    });
    expect(
      selectFallbackTarget({
        router: sameProvider,
        current: { provider: "opencode", model: "qwen3" },
        installedProviders: installed,
        skipProviders: new Set(["opencode"]),
      }),
    ).toEqual({ provider: "opencode", model: "glm" });
  });
});

describe("normalizeRouterTargets", () => {
  it("drops duplicates while preserving order", () => {
    expect(
      normalizeRouterTargets([
        { provider: "codex", model: "gpt-5" },
        { provider: "codex", model: "gpt-5" },
        { provider: "cline", model: null },
      ]),
    ).toEqual([
      { provider: "codex", model: "gpt-5" },
      { provider: "cline", model: null },
    ]);
  });
});

describe("isRetryableRouterFailure", () => {
  it.each([
    "You are out of credits",
    "quota exceeded for this model",
    "429 Too Many Requests",
    "insufficient_quota",
    "usage limit reached",
    "Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models.",
    "daily limit reached for this model",
  ])("treats %s as retryable", (error) => {
    expect(isRetryableRouterFailure({ error })).toBe(true);
  });

  it.each([
    "model not found",
    "invalid api key",
    "process exited with code 1",
    "OpenCode helper server exited (4294967295)",
    "",
  ])("does not fall back on %s", (error) => {
    expect(isRetryableRouterFailure({ error })).toBe(false);
  });

  it("reads the provider code and diagnostic", () => {
    expect(isRetryableRouterFailure({ error: "failed", code: "402" })).toBe(true);
    expect(
      isRetryableRouterFailure({ error: "failed", diagnostic: "credit balance is too low" }),
    ).toBe(true);
  });
});

describe("ModelRouterSchema", () => {
  it("stores an optional icon and rejects an empty one", () => {
    const stored = {
      id: "router-1",
      name: "Claude",
      mode: "fallback" as const,
      targets: [{ provider: "claude", model: "claude-haiku" }],
    };
    expect(ModelRouterSchema.parse({ ...stored, icon: "claude" }).icon).toBe("claude");
    expect(ModelRouterSchema.parse(stored).icon).toBeUndefined();
    expect(ModelRouterSchema.safeParse({ ...stored, icon: "" }).success).toBe(false);
  });
});

describe("isProviderCrashFailure", () => {
  it.each([
    "OpenCode helper server exited (4294967295)",
    "process exited with code 1",
    "socket hang up",
    "Transport: connection reset",
    "acp session is closed",
    "ACP session is closed",
  ])("treats %s as a crash to retry on the same provider", (error) => {
    expect(isProviderCrashFailure({ error })).toBe(true);
  });

  it.each(["Free usage limit reached", "model not found", ""])(
    "does not treat %s as a crash",
    (error) => {
      expect(isProviderCrashFailure({ error })).toBe(false);
    },
  );
});

describe("isSessionCorruptionFailure", () => {
  it("detects an invalid tool call in the stored session", () => {
    expect(
      isSessionCorruptionFailure({
        error:
          "Upstream request failed: [invalid_value] Validation: `messages[451].tool_calls[0].function.arguments` must be a valid JSON object string",
      }),
    ).toBe(true);
  });

  it("does not treat an oversized tool list as a corrupt session", () => {
    const error =
      "Upstream request failed: [invalid_value] Invalid value for 'tools': maximum number of items is 128.";
    expect(isSessionCorruptionFailure({ error })).toBe(false);
    expect(isSessionCorruptionFailure({ error, diagnostic: error })).toBe(false);
  });

  it("detects an assistant turn missing reasoning_content", () => {
    expect(
      isSessionCorruptionFailure({
        error:
          "Missing required parameter: 'messages[107].reasoning_content'. This model needs the reasoning of every earlier assistant message: send back the 'reasoning_content' returned with that message. If 'reasoning_content' is not available, consider starting a new session or conversation history.",
      }),
    ).toBe(true);
  });

  it("reads the reasoning_content failure from the diagnostic", () => {
    expect(
      isSessionCorruptionFailure({
        error: "Internal error",
        diagnostic:
          "Missing required parameter: 'messages[3].reasoning_content' | code=-32603 | data={\"status\":400}",
      }),
    ).toBe(true);
  });

  it.each(["Free usage limit reached", "OpenCode helper server exited (4294967295)"])(
    "ignores %s",
    (error) => {
      expect(isSessionCorruptionFailure({ error })).toBe(false);
    },
  );
});

describe("isToolSurfaceOverflowFailure", () => {
  it.each([
    "Upstream request failed: [invalid_value] Invalid value for 'tools': maximum number of items is 128.",
    "Upstream request failed: [invalid_value] Invalid value for 'tools': maximum number of items is 64.",
    "invalid request: too many tools for this model",
  ])("treats %s as a tool surface overflow", (error) => {
    expect(isToolSurfaceOverflowFailure({ error })).toBe(true);
  });

  it.each([
    "Upstream request failed: [invalid_value] Validation: `messages[451].tool_calls[0].function.arguments` must be a valid JSON object string",
    "Free usage limit reached",
    "",
  ])("does not treat %s as a tool surface overflow", (error) => {
    expect(isToolSurfaceOverflowFailure({ error })).toBe(false);
  });

  it("reads the overflow from the diagnostic", () => {
    expect(
      isToolSurfaceOverflowFailure({
        error: "Internal error",
        diagnostic: "Invalid value for 'tools': maximum number of items is 128.",
      }),
    ).toBe(true);
  });
});

describe("parseToolItemLimit", () => {
  it("reads the ceiling the provider names", () => {
    expect(
      parseToolItemLimit({
        error:
          "Upstream request failed: [invalid_value] Invalid value for 'tools': maximum number of items is 128.",
      }),
    ).toBe(128);
  });

  it("returns null when the failure names no ceiling", () => {
    expect(parseToolItemLimit({ error: "too many tools for this model" })).toBeNull();
    expect(parseToolItemLimit({ error: "quota exceeded" })).toBeNull();
  });
});
