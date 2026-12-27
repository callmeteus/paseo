import { describe, expect, test, vi } from "vitest";
import type { AgentManager } from "./agent-manager.js";
import { suggestNextMessageForAgent } from "./next-message-suggestion.js";

const logger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

function fakeManager(timeline: unknown[]): AgentManager {
  return {
    getAgent: () => ({
      provider: "claude",
      cwd: "/repo",
      config: { provider: "claude", model: "sonnet" },
    }),
    getTimeline: () => timeline,
  } as unknown as AgentManager;
}

describe("suggestNextMessageForAgent", () => {
  test("returns trimmed suggestion from the agent provider", async () => {
    const generate = vi.fn(async () => ({ suggestion: "  deixa como tá então  " }));
    const result = await suggestNextMessageForAgent({
      agentManager: fakeManager([
        { type: "user_message", text: "O que você acha?" },
        { type: "assistant_message", text: "Deixaria como tá por enquanto." },
      ]),
      agentId: "agent-1",
      logger,
      deps: { generate: generate as never },
    });
    expect(result).toBe("deixa como tá então");
    const options = generate.mock.calls[0][0] as {
      providers: unknown[];
      prompt: string;
      persistSession?: boolean;
    };
    expect(options.providers).toEqual([{ provider: "claude", model: "sonnet" }]);
    expect(options.persistSession).toBe(false);
    expect(options.prompt).toContain("Assistant: Deixaria como tá por enquanto.");
  });

  test("returns null when there is no transcript", async () => {
    const generate = vi.fn();
    const result = await suggestNextMessageForAgent({
      agentManager: fakeManager([]),
      agentId: "agent-1",
      logger,
      deps: { generate: generate as never },
    });
    expect(result).toBeNull();
    expect(generate).not.toHaveBeenCalled();
  });

  test("returns null when generation fails", async () => {
    const result = await suggestNextMessageForAgent({
      agentManager: fakeManager([{ type: "user_message", text: "oi" }]),
      agentId: "agent-1",
      logger,
      deps: {
        generate: vi.fn(async () => {
          throw new Error("provider down");
        }) as never,
      },
    });
    expect(result).toBeNull();
  });

  test("gives up on a generation that never finishes", async () => {
    // A provider turn that never ends must not hold the request (and its process) forever.
    const untilAborted = (signal: AbortSignal | undefined) =>
      new Promise<never>((_, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    const generate = vi.fn((options: { signal?: AbortSignal }) => untilAborted(options.signal));
    const result = await suggestNextMessageForAgent({
      agentManager: fakeManager([{ type: "user_message", text: "oi" }]),
      agentId: "agent-1",
      logger,
      timeoutMs: 20,
      deps: { generate: generate as never },
    });
    expect(result).toBeNull();
  });
});
