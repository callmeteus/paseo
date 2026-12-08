import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_FIRST_RESPONSE_ATTEMPTS,
  DEFAULT_FIRST_RESPONSE_MEDIA_TIMEOUT_MS,
  DEFAULT_FIRST_RESPONSE_RETRY_BASE_MS,
  DEFAULT_FIRST_RESPONSE_TIMEOUT_MS,
  firstResponseRetryDelayMs,
  promptHasMedia,
  resolveFirstResponsePolicy,
} from "./first-response.js";

const ENV_KEYS = [
  "PASEO_FIRST_RESPONSE_TIMEOUT_MS",
  "PASEO_FIRST_RESPONSE_MEDIA_TIMEOUT_MS",
  "PASEO_FIRST_RESPONSE_ATTEMPTS",
  "PASEO_FIRST_RESPONSE_RETRY_BASE_MS",
] as const;

afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

describe("first response policy", () => {
  it("uses 45s and three attempts for text", () => {
    expect(resolveFirstResponsePolicy("classifique")).toEqual({
      timeoutMs: DEFAULT_FIRST_RESPONSE_TIMEOUT_MS,
      maxAttempts: DEFAULT_FIRST_RESPONSE_ATTEMPTS,
      retryBaseMs: DEFAULT_FIRST_RESPONSE_RETRY_BASE_MS,
    });
    expect(firstResponseRetryDelayMs(resolveFirstResponsePolicy("classifique"), 2)).toBe(1_000);
    expect(firstResponseRetryDelayMs(resolveFirstResponsePolicy("classifique"), 3)).toBe(2_000);
  });

  it("waits longer when the prompt has an image or a file", () => {
    const image = [{ type: "image" as const, mimeType: "image/png", data: "abc" }];
    const file = [
      {
        type: "uploaded_file" as const,
        id: "file-1",
        fileName: "card.pdf",
        mimeType: "application/pdf",
        size: 3,
        path: "/tmp/card.pdf",
      },
    ];
    expect(promptHasMedia("plain")).toBe(false);
    expect(promptHasMedia([{ type: "text", text: "plain" }])).toBe(false);
    expect(promptHasMedia(image)).toBe(true);
    expect(promptHasMedia(file)).toBe(true);
    expect(resolveFirstResponsePolicy(image).timeoutMs).toBe(
      DEFAULT_FIRST_RESPONSE_MEDIA_TIMEOUT_MS,
    );
    expect(resolveFirstResponsePolicy(file).timeoutMs).toBe(
      DEFAULT_FIRST_RESPONSE_MEDIA_TIMEOUT_MS,
    );
  });

  it("reads positive env values and ignores the rest", () => {
    process.env.PASEO_FIRST_RESPONSE_TIMEOUT_MS = "5000";
    process.env.PASEO_FIRST_RESPONSE_MEDIA_TIMEOUT_MS = "0";
    process.env.PASEO_FIRST_RESPONSE_ATTEMPTS = "2";
    process.env.PASEO_FIRST_RESPONSE_RETRY_BASE_MS = "nope";
    expect(resolveFirstResponsePolicy("text")).toMatchObject({
      timeoutMs: 5_000,
      maxAttempts: 2,
      retryBaseMs: DEFAULT_FIRST_RESPONSE_RETRY_BASE_MS,
    });
    expect(
      resolveFirstResponsePolicy([{ type: "image", mimeType: "image/png", data: "abc" }]).timeoutMs,
    ).toBe(DEFAULT_FIRST_RESPONSE_MEDIA_TIMEOUT_MS);
  });

  it("lets a caller override the env", () => {
    process.env.PASEO_FIRST_RESPONSE_TIMEOUT_MS = "5000";
    expect(
      resolveFirstResponsePolicy("text", { timeoutMs: 250, maxAttempts: 1, retryBaseMs: 10 }),
    ).toEqual({ timeoutMs: 250, maxAttempts: 1, retryBaseMs: 10 });
  });
});
