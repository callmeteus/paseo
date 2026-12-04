import { describe, expect, it, vi } from "vitest";

import type { AgentStreamEvent } from "../../../agent-sdk-types.js";

import { FIRST_RESPONSE_TIMEOUT_MS, SessionTurns } from "./turns.js";

function turns(events: AgentStreamEvent[], interrupt = vi.fn(async () => undefined)): SessionTurns {
  return new SessionTurns({
    client: () =>
      ({
        session: {
          prompt: () => new Promise(() => undefined),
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
  });
}

describe("SessionTurns first response", () => {
  it("stops a turn that never receives a model token", async () => {
    vi.useFakeTimers();
    const events: AgentStreamEvent[] = [];
    const interrupt = vi.fn(async () => undefined);
    const session = turns(events, interrupt);
    await session.startTurn("classifique");
    await vi.advanceTimersByTimeAsync(FIRST_RESPONSE_TIMEOUT_MS);
    const failed = events.find((event) => event.type === "turn_failed");
    expect(interrupt).toHaveBeenCalledWith({ sessionID: "ses_test" });
    expect(failed).toMatchObject({
      type: "turn_failed",
      error: expect.stringContaining("e7/kevin"),
    });
    vi.useRealTimers();
  });

  it("keeps waiting once the model has started", async () => {
    vi.useFakeTimers();
    const events: AgentStreamEvent[] = [];
    const session = turns(events);
    await session.startTurn("classifique");
    session.noteModelResponse();
    await vi.advanceTimersByTimeAsync(FIRST_RESPONSE_TIMEOUT_MS);
    expect(events.some((event) => event.type === "turn_failed")).toBe(false);
    vi.useRealTimers();
  });
});
