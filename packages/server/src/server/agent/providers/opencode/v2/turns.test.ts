import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentPromptInput, AgentStreamEvent } from "../../../agent-sdk-types.js";

import {
  DEFAULT_FIRST_RESPONSE_MEDIA_TIMEOUT_MS,
  type FirstResponseOverride,
} from "./first-response.js";
import { FIRST_RESPONSE_TIMEOUT_MS, SessionTurns } from "./turns.js";

function turns(
  events: AgentStreamEvent[],
  interrupt = vi.fn(async () => undefined),
  prompt = vi.fn(() => new Promise(() => undefined)),
  firstResponse?: FirstResponseOverride,
): SessionTurns {
  return new SessionTurns({
    client: () =>
      ({
        session: {
          prompt,
          interrupt,
          active: async () => ({}),
        },
      }) as never,
    id: "ses_test",
    cwd: "/tmp",
    signal: new AbortController().signal,
    emit: (event) => {
      events.push(event);
    },
    reconcile: async () => {
      throw new Error("not used");
    },
    clearPermissions: async () => undefined,
    reportReconciliationError: () => undefined,
    modelLabel: () => "e7/kevin",
    firstResponse,
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("SessionTurns first response", () => {
  it("retries a silent turn and fails only after the last attempt", async () => {
    vi.useFakeTimers();
    const events: AgentStreamEvent[] = [];
    const interrupt = vi.fn(async () => undefined);
    const prompt = vi.fn(() => new Promise(() => undefined));
    const session = turns(events, interrupt, prompt);
    await session.startTurn("classifique");

    await vi.advanceTimersByTimeAsync(FIRST_RESPONSE_TIMEOUT_MS);
    expect(events.filter((event) => event.type === "turn_retrying")).toEqual([
      expect.objectContaining({ attempt: 2, maxAttempts: 3, delayMs: 1_000 }),
    ]);
    expect(events.some((event) => event.type === "turn_failed")).toBe(false);

    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(FIRST_RESPONSE_TIMEOUT_MS);
    expect(events.filter((event) => event.type === "turn_retrying")).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(2_000);
    await vi.advanceTimersByTimeAsync(FIRST_RESPONSE_TIMEOUT_MS);

    expect(prompt).toHaveBeenCalledTimes(3);
    expect(interrupt).toHaveBeenCalledTimes(3);
    expect(events.filter((event) => event.type === "turn_failed")).toEqual([
      expect.objectContaining({
        type: "turn_failed",
        error: expect.stringContaining("within 45s on e7/kevin"),
        code: "first_response_timeout",
        retryOwned: true,
        attempts: 3,
      }),
    ]);
    expect(events.filter((event) => event.type === "turn_started")).toHaveLength(1);
  });

  it("succeeds on the second attempt when the model answers after the retry", async () => {
    vi.useFakeTimers();
    const events: AgentStreamEvent[] = [];
    const prompt = vi.fn(() => new Promise(() => undefined));
    const session = turns(
      events,
      vi.fn(async () => undefined),
      prompt,
      {
        timeoutMs: 1_000,
        retryBaseMs: 100,
        maxAttempts: 3,
      },
    );
    await session.startTurn("classifique");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(events.some((event) => event.type === "turn_retrying")).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(prompt).toHaveBeenCalledTimes(2);
    session.noteModelResponse();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(events.some((event) => event.type === "turn_failed")).toBe(false);
    expect(events.filter((event) => event.type === "turn_retrying")).toHaveLength(1);
  });

  it("does not retry once a token or a tool call has already arrived", async () => {
    vi.useFakeTimers();
    const events: AgentStreamEvent[] = [];
    const interrupt = vi.fn(async () => undefined);
    const prompt = vi.fn(() => new Promise(() => undefined));
    const session = turns(events, interrupt, prompt);
    await session.startTurn("classifique");
    session.noteModelResponse();
    await vi.advanceTimersByTimeAsync(FIRST_RESPONSE_TIMEOUT_MS * 3 + 10_000);
    expect(events.some((event) => event.type === "turn_failed")).toBe(false);
    expect(events.some((event) => event.type === "turn_retrying")).toBe(false);
    expect(interrupt).not.toHaveBeenCalled();
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it("waits the longer media deadline before the first retry", async () => {
    vi.useFakeTimers();
    const events: AgentStreamEvent[] = [];
    const prompt: AgentPromptInput = [{ type: "image", mimeType: "image/png", data: "abc" }];
    const session = turns(events);
    await session.startTurn(prompt);
    await vi.advanceTimersByTimeAsync(FIRST_RESPONSE_TIMEOUT_MS);
    expect(events.some((event) => event.type === "turn_retrying")).toBe(false);
    await vi.advanceTimersByTimeAsync(
      DEFAULT_FIRST_RESPONSE_MEDIA_TIMEOUT_MS - FIRST_RESPONSE_TIMEOUT_MS,
    );
    expect(events.filter((event) => event.type === "turn_retrying")).toEqual([
      expect.objectContaining({ attempt: 2, delayMs: 1_000 }),
    ]);
    expect(events.some((event) => event.type === "turn_failed")).toBe(false);
  });
});
