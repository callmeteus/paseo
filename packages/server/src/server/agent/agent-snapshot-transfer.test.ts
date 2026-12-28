import { describe, expect, it } from "vitest";
import type { AgentSnapshot } from "@getpaseo/protocol/agent-snapshot";
import type { StoredAgentRecord } from "./agent-storage.js";
import type { AgentTimelineItem, ManagedAgent } from "./agent-sdk-types.js";
import {
  buildImportedSystemPrompt,
  buildImportedTimelineRows,
  exportAgentSnapshot,
} from "./agent-snapshot-transfer";
import { PORTED_CONTEXT_MARKER } from "./system-prompt";

function snapshot(overrides: Partial<AgentSnapshot> = {}): AgentSnapshot {
  return {
    version: "paseo.agent-snapshot/v1",
    agentId: "source-agent",
    title: "Ported chat",
    provider: "cline",
    model: "cline-pro",
    cwd: "/tmp/project",
    createdAt: "2026-01-01T00:00:00.000Z",
    turns: [],
    ...overrides,
  };
}

describe("buildImportedTimelineRows", () => {
  it("restores the user's images and attachments onto the imported message", () => {
    const rows = buildImportedTimelineRows(
      snapshot({
        turns: [
          {
            role: "user",
            blocks: [{ type: "text", text: "look at this" }],
            images: [{ mimeType: "image/png", data: "abc" }],
            attachments: [{ type: "text", mimeType: "text/plain", text: "log excerpt" }],
            timestamp: "2026-01-01T00:00:01.000Z",
          },
        ],
      }),
      "opencode",
    );

    expect(rows[0]?.item).toEqual({
      type: "user_message",
      text: "look at this",
      images: [{ mimeType: "image/png", data: "abc" }],
      attachments: [{ type: "text", mimeType: "text/plain", text: "log excerpt" }],
    });
  });

  it("restores an image-only message without inventing text", () => {
    const rows = buildImportedTimelineRows(
      snapshot({
        turns: [
          {
            role: "user",
            blocks: [],
            images: [{ mimeType: "image/png", data: "abc" }],
            timestamp: "2026-01-01T00:00:01.000Z",
          },
        ],
      }),
      "opencode",
    );

    expect(rows[0]?.item).toEqual({
      type: "user_message",
      text: "",
      images: [{ mimeType: "image/png", data: "abc" }],
    });
  });

  it("projects imported turns and records the porting marker last", () => {
    const rows = buildImportedTimelineRows(
      snapshot({
        turns: [
          {
            role: "user",
            blocks: [{ type: "text", text: "hi" }],
            timestamp: "2026-01-01T00:00:01.000Z",
          },
          {
            role: "assistant",
            blocks: [{ type: "text", text: "hello" }],
            timestamp: "2026-01-01T00:00:02.000Z",
          },
        ],
      }),
      "opencode",
    );

    expect(rows.map((row) => row.item)).toEqual([
      { type: "user_message", text: "hi" },
      { type: "assistant_message", text: "hello" },
      {
        type: "porting",
        status: "completed",
        fromProvider: "cline",
        toProvider: "opencode",
      },
    ]);
    expect(rows.map((row) => row.seq)).toEqual([1, 2, 3]);
  });

  it("records the marker even when the snapshot has no turns", () => {
    const rows = buildImportedTimelineRows(snapshot(), "kilo");

    expect(rows).toEqual([
      expect.objectContaining({
        seq: 1,
        item: {
          type: "porting",
          status: "completed",
          fromProvider: "cline",
          toProvider: "kilo",
        },
      }),
    ]);
  });
});

describe("buildImportedSystemPrompt", () => {
  it("wraps snapshot turns in the ported-from marker block", () => {
    const keyword = "pindamonhangaba";
    const prompt = buildImportedSystemPrompt(
      snapshot({
        turns: [
          {
            role: "user",
            blocks: [{ type: "text", text: `Remember ${keyword}` }],
            timestamp: "2026-01-01T00:00:01.000Z",
          },
        ],
      }),
    );
    expect(prompt).toBeDefined();
    expect(prompt).toContain(PORTED_CONTEXT_MARKER);
    expect(prompt).toContain("cline");
    expect(prompt).toContain(keyword);
    expect(prompt).toContain("User: Remember");
  });

  it("renders the user's attachments into the transcript and keeps images out of it", () => {
    const prompt = buildImportedSystemPrompt(
      snapshot({
        turns: [
          {
            role: "user",
            blocks: [{ type: "text", text: "check the logs" }],
            images: [{ mimeType: "image/png", data: "raw-bytes-abc" }],
            attachments: [
              {
                type: "uploaded_file",
                id: "file-1",
                fileName: "server.log",
                mimeType: "text/plain",
                size: 2048,
                path: "/tmp/server.log",
              },
            ],
            timestamp: "2026-01-01T00:00:01.000Z",
          },
        ],
      }),
    );
    expect(prompt).toContain("Uploaded file: server.log");
    expect(prompt).not.toContain("raw-bytes-abc");
  });
});

describe("exportAgentSnapshot", () => {
  function storageWith(record: StoredAgentRecord) {
    return { get: async () => record };
  }

  function managerWith(items: AgentTimelineItem[]) {
    return {
      getAgent: () => ({}) as ManagedAgent,
      getTimeline: () => items,
      getSearchableTimelineRows: async () => [],
    } as unknown as Parameters<typeof exportAgentSnapshot>[0]["agentManager"];
  }

  const record = {
    id: "agent-1",
    provider: "opencode",
    cwd: "/tmp/project",
    createdAt: "2026-01-01T00:00:00.000Z",
    labels: {},
  } as unknown as StoredAgentRecord;

  it("carries the user's images and attachments on the turn", async () => {
    const items: AgentTimelineItem[] = [
      {
        type: "user_message",
        text: "look at this",
        images: [{ mimeType: "image/png", data: "abc" }],
        attachments: [{ type: "text", mimeType: "text/plain", text: "log excerpt" }],
      },
      { type: "assistant_message", text: "I see it." },
    ];
    const exported = await exportAgentSnapshot({
      storage: storageWith(record),
      agentManager: managerWith(items),
      agentId: "agent-1",
    });
    expect(exported.turns[0]).toMatchObject({
      role: "user",
      images: [{ mimeType: "image/png", data: "abc" }],
      attachments: [{ type: "text", mimeType: "text/plain", text: "log excerpt" }],
    });
  });

  it("keeps an image-only message even though it has no text", async () => {
    const items: AgentTimelineItem[] = [
      { type: "user_message", text: "", images: [{ mimeType: "image/png", data: "abc" }] },
    ];
    const exported = await exportAgentSnapshot({
      storage: storageWith(record),
      agentManager: managerWith(items),
      agentId: "agent-1",
    });
    expect(exported.turns).toEqual([
      { role: "user", blocks: [], images: [{ mimeType: "image/png", data: "abc" }] },
    ]);
  });
});
