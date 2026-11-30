import { describe, expect, it } from "vitest";
import { retryMessageIdForPrompt } from "./retry-prompt-identity";

describe("retryMessageIdForPrompt", () => {
  it("reuses the last user row when the retry is that same prompt", () => {
    expect(
      retryMessageIdForPrompt("faz deploy", {
        text: "faz deploy",
        clientMessageId: "client-message-1",
      }),
    ).toBe("client-message-1");
  });

  it("issues a new id when the last user row is a different prompt", () => {
    const messageId = retryMessageIdForPrompt("try again", {
      text: "faz deploy",
      clientMessageId: "client-message-1",
    });
    expect(messageId).not.toBe("client-message-1");
    expect(messageId.length).toBeGreaterThan(0);
  });

  it("issues a new id when the last user row has no client identity", () => {
    const messageId = retryMessageIdForPrompt("faz deploy", { text: "faz deploy" });
    expect(messageId.length).toBeGreaterThan(0);
  });
});
