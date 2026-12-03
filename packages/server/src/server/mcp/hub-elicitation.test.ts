import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HUB_ELICITATION_TIMEOUT_MS,
  acpElicitResult,
  forwardHubElicitation,
  hubElicitationRouter,
  type HubElicitationAnswer,
  type HubElicitationPrompt,
} from "./hub-elicitation.js";

function answerOf(answer: HubElicitationAnswer) {
  return vi.fn(async () => answer);
}

describe("hubElicitationRouter", () => {
  afterEach(() => hubElicitationRouter.reset());

  it("forwards a prompt with the server, the last tool, and the timeout", async () => {
    const ask = answerOf({ action: "accept", content: { confirm: true } });
    hubElicitationRouter.register("agent-1", "session-1", { ask, cancel: () => undefined });
    hubElicitationRouter.noteToolCall("agent-1", "lm_prod_ssh_exec");

    const forwarded = forwardHubElicitation("agent-1", {
      server: "luckymaker-prod",
      message: "Run hostname on prod-1?",
      requestedSchema: { type: "object", properties: {} },
    });

    expect(forwarded).not.toBeNull();
    await expect(forwarded).resolves.toEqual({ action: "accept", content: { confirm: true } });
    expect(ask).toHaveBeenCalledWith({
      server: "luckymaker-prod",
      tool: "lm_prod_ssh_exec",
      message: "Run hostname on prod-1?",
      requestedSchema: { type: "object", properties: {} },
      timeoutMs: HUB_ELICITATION_TIMEOUT_MS,
    });
  });

  it("keeps the local card for an agent no Hub created", () => {
    expect(
      forwardHubElicitation("local-agent", {
        server: "local",
        message: "confirm",
        requestedSchema: {},
      }),
    ).toBeNull();
    expect(
      forwardHubElicitation(undefined, {
        server: "local",
        message: "confirm",
        requestedSchema: {},
      }),
    ).toBeNull();
  });

  it("declines what a closed session left waiting", async () => {
    const cancel = vi.fn();
    hubElicitationRouter.register("agent-1", "session-1", {
      ask: () => Promise.resolve({ action: "accept", content: {} }),
      cancel,
    });
    hubElicitationRouter.register("agent-2", "session-2", {
      ask: () => Promise.resolve({ action: "accept", content: {} }),
      cancel,
    });

    hubElicitationRouter.unregisterSession("session-1");

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(hubElicitationRouter.has("agent-1")).toBe(false);
    expect(hubElicitationRouter.has("agent-2")).toBe(true);
  });

  it("forgets the tool of an agent that goes away", async () => {
    const ask = answerOf({ action: "decline" });
    hubElicitationRouter.register("agent-1", "session-1", { ask, cancel: () => undefined });
    hubElicitationRouter.noteToolCall("agent-1", "lm_prod_exec");
    hubElicitationRouter.unregisterAgent("agent-1");
    hubElicitationRouter.register("agent-1", "session-1", { ask, cancel: () => undefined });

    await forwardHubElicitation("agent-1", {
      server: "luckymaker-prod",
      message: "confirm",
      requestedSchema: {},
    });

    expect(ask.mock.calls[0]?.[0]).toMatchObject({ tool: null });
  });
});

describe("acpElicitResult", () => {
  it("returns the fields on accept and no content on decline", () => {
    expect(acpElicitResult({ action: "accept", content: { grant_any: true } })).toEqual({
      action: "accept",
      content: { grant_any: true },
    });
    expect(acpElicitResult({ action: "decline" })).toEqual({ action: "decline" });
  });
});
