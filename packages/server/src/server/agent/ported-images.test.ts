import { describe, expect, it } from "vitest";
import type { AgentTimelineRow } from "./agent-timeline-store-types.js";
import type { AgentPromptContentBlock } from "./agent-sdk-types.js";
import {
  collectPortedImages,
  promptWithPortedImages,
  type PortedImagesAgent,
} from "./ported-images.js";

function row(seq: number, item: AgentTimelineRow["item"]): AgentTimelineRow {
  return { seq, timestamp: "2026-01-01T00:00:00.000Z", item };
}

function agent(overrides: Partial<PortedImagesAgent> = {}): PortedImagesAgent {
  return { pendingPortedImages: true, ...overrides };
}

describe("collectPortedImages", () => {
  it("collects the images of user messages in conversation order", async () => {
    const rows = [
      row(1, {
        type: "user_message",
        text: "look",
        images: [{ mimeType: "image/png", data: "a" }],
      }),
      row(2, { type: "assistant_message", text: "I see it." }),
      row(3, {
        type: "user_message",
        text: "and this",
        images: [{ mimeType: "image/jpeg", data: "b" }],
      }),
    ];
    expect(await collectPortedImages(rows)).toEqual([
      { mimeType: "image/png", data: "a" },
      { mimeType: "image/jpeg", data: "b" },
    ]);
  });

  it("ignores non-user rows and messages without images", async () => {
    const rows = [
      row(1, { type: "assistant_message", text: "no images here" }),
      row(2, { type: "user_message", text: "text only" }),
      row(3, { type: "error", message: "boom" }),
    ];
    expect(await collectPortedImages(rows)).toEqual([]);
  });

  it("returns nothing without rows", async () => {
    expect(await collectPortedImages(undefined)).toEqual([]);
  });

  it("keeps the most recent images past the cap", async () => {
    const rows = Array.from({ length: 12 }, (_unused, index) =>
      row(index + 1, {
        type: "user_message",
        text: `shot ${index + 1}`,
        images: [{ mimeType: "image/png", data: `img-${index + 1}` }],
      }),
    );
    const images = await collectPortedImages(rows);
    expect(images).toHaveLength(8);
    expect(images[0]?.data).toBe("img-5");
    expect(images[7]?.data).toBe("img-12");
  });
});

describe("promptWithPortedImages", () => {
  const rows = [
    row(1, { type: "user_message", text: "look", images: [{ mimeType: "image/png", data: "a" }] }),
  ];

  it("attaches the ported images after the text of a string prompt", async () => {
    const prompt = await promptWithPortedImages(agent({ portedTimeline: rows }), "continue");
    expect(prompt).toEqual([
      { type: "text", text: "continue" },
      { type: "image", data: "a", mimeType: "image/png" },
    ]);
  });

  it("attaches the ported images after the first text block of a block prompt", async () => {
    const prompt = await promptWithPortedImages(agent({ portedTimeline: rows }), [
      { type: "text", text: "continue" },
      { type: "text", text: "more context", mimeType: "text/plain" },
    ] as unknown as AgentPromptContentBlock[]);
    expect(prompt).toEqual([
      { type: "text", text: "continue" },
      { type: "image", data: "a", mimeType: "image/png" },
      { type: "text", text: "more context", mimeType: "text/plain" },
    ]);
  });

  it("passes the prompt through once the ported images were delivered", async () => {
    const prompt = await promptWithPortedImages(
      agent({ pendingPortedImages: false, portedTimeline: rows }),
      "continue",
    );
    expect(prompt).toBe("continue");
  });

  it("passes the prompt through for chats that were never ported", async () => {
    const prompt = await promptWithPortedImages(agent({ portedTimeline: [] }), "continue");
    expect(prompt).toBe("continue");
    expect(await promptWithPortedImages(agent(), "continue")).toBe("continue");
  });
});
