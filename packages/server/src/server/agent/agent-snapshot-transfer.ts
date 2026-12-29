import type {
  AgentSnapshot,
  AgentSnapshotBlock,
  AgentSnapshotTurn,
} from "@getpaseo/protocol/agent-snapshot";

import type { AgentAttachment } from "@getpaseo/protocol/messages";
import type { AgentSessionConfig, AgentTimelineItem } from "./agent-sdk-types.js";
import type { AgentTimelineRow } from "./agent-timeline-store-types.js";
import type { AgentManager } from "./agent-manager.js";
import type { ManagedAgent } from "./agent-manager.js";
import { renderTimelineAttachments } from "./prompt-attachments.js";
import { MAX_PORTED_TRANSCRIPT_CHARS } from "./agent-provider-swap.js";
import { PORTED_CONTEXT_MARKER, preserveSuffixSystemPrompt } from "./system-prompt.js";
import type { AgentStorage, StoredAgentRecord } from "./agent-storage.js";
import { inlineTimelineUserImages } from "./timeline-user-images.js";

type SnapshotAgentManager = Pick<
  AgentManager,
  "createAgent" | "getTimeline" | "getSearchableTimelineRows"
>;

export interface ExportAgentSnapshotInput {
  storage: Pick<AgentStorage, "get">;
  agentManager: Pick<AgentManager, "getAgent" | "getTimeline" | "getSearchableTimelineRows">;
  agentId: string;
}

export interface ImportAgentSnapshotInput {
  storage: Pick<AgentStorage, "get" | "upsert">;
  agentManager: SnapshotAgentManager;
  snapshot: AgentSnapshot;
  targetProvider: string;
  targetModel: string | null;
  workspaceId: string;
  sourceHost?: string;
}

export interface ImportedAgentSnapshot {
  agentId: string;
}

export class AgentSnapshotTransferError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AgentSnapshotTransferError";
  }
}

function readTextBlocks(blocks: readonly AgentSnapshotBlock[]): string {
  return blocks
    .filter((block) => block.type === "text")
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join("\n\n");
}

async function buildSnapshotTurn(item: AgentTimelineItem): Promise<AgentSnapshotTurn | null> {
  switch (item.type) {
    case "user_message": {
      const text = item.text.trim();
      const images = await inlineTimelineUserImages(item.images);
      const attachments = item.attachments?.length ? item.attachments : undefined;
      // An image-only or attachment-only message keeps its place in the conversation.
      if (!text && images.length === 0 && !attachments) return null;
      return {
        role: "user",
        blocks: text ? [{ type: "text", text }] : [],
        ...(images.length > 0 ? { images } : {}),
        ...(attachments ? { attachments } : {}),
      };
    }
    case "assistant_message": {
      const text = item.text.trim();
      return text ? { role: "assistant", blocks: [{ type: "text", text }] } : null;
    }
    case "reasoning": {
      const text = item.text.trim();
      return text ? { role: "assistant", blocks: [{ type: "text", text }] } : null;
    }
    case "tool_call":
      return {
        role: "assistant",
        blocks: [
          {
            type: "tool_call",
            id: item.callId,
            name: item.name,
            args: item.detail,
          },
          ...(item.status === "failed"
            ? [
                {
                  type: "tool_result" as const,
                  toolCallId: item.callId,
                  result: item.error,
                  isError: true,
                },
              ]
            : []),
        ],
      };
    case "notification":
      return { role: "system", blocks: [{ type: "text", text: item.message }] };
    case "error":
      return { role: "system", blocks: [{ type: "text", text: item.message }] };
    default:
      return null;
  }
}

export async function buildSnapshotTurns(
  items: readonly AgentTimelineItem[],
): Promise<AgentSnapshotTurn[]> {
  const turns: AgentSnapshotTurn[] = [];
  for (const item of items) {
    const turn = await buildSnapshotTurn(item);
    if (turn) turns.push(turn);
  }
  return turns;
}

export async function exportAgentSnapshot(input: ExportAgentSnapshotInput): Promise<AgentSnapshot> {
  const record = await input.storage.get(input.agentId);
  if (!record) {
    throw new AgentSnapshotTransferError("agent.notFound", `Agent ${input.agentId} not found`);
  }
  let items: AgentTimelineItem[] = [];
  if (input.agentManager.getAgent(input.agentId)) {
    items = input.agentManager.getTimeline(input.agentId);
  }
  if (items.length === 0) {
    // Fall back to the durable store when the in-memory timeline is empty (a
    // chat that was never opened in this daemon, or one whose provider history
    // has not been hydrated yet).
    try {
      const rows = await input.agentManager.getSearchableTimelineRows(input.agentId);
      if (rows.length > 0) items = rows.map((row) => row.item);
    } catch {
      // keep empty
    }
  }
  return {
    version: "paseo.agent-snapshot/v1",
    agentId: record.id,
    title: record.title ?? null,
    provider: record.provider,
    model: record.config?.model ?? null,
    cwd: record.cwd,
    ...(record.workspaceId ? { workspaceId: record.workspaceId } : {}),
    createdAt: record.createdAt,
    turns: await buildSnapshotTurns(items),
    ...(record.migratedFrom ? { migratedFrom: record.migratedFrom } : {}),
  };
}

/**
 * Reduce a snapshot to the plain transcript the target provider receives as
 * context. Kept separate from the timeline projection so the imported agent's
 * system prompt reads like a conversation, not a serialized timeline.
 */
export function buildSnapshotTranscript(snapshot: AgentSnapshot): string {
  const lines: string[] = [];
  for (const turn of snapshot.turns) {
    const attachmentText = turn.role === "user" ? renderTimelineAttachments(turn.attachments) : "";
    const text = [readTextBlocks(turn.blocks), attachmentText].filter(Boolean).join("\n\n");
    if (!text) continue;
    if (turn.role === "user") lines.push(`User: ${text}`);
    else if (turn.role === "assistant") lines.push(`Assistant: ${text}`);
    else lines.push(`System: ${text}`);
  }
  const transcript = lines.join("\n\n").trim();
  if (transcript.length <= MAX_PORTED_TRANSCRIPT_CHARS) {
    return transcript;
  }
  return transcript.slice(transcript.length - MAX_PORTED_TRANSCRIPT_CHARS);
}

export function buildImportedSystemPrompt(snapshot: AgentSnapshot): string | undefined {
  const transcript = buildSnapshotTranscript(snapshot);
  if (!transcript) return undefined;
  const portedBlock = `${PORTED_CONTEXT_MARKER} ${snapshot.provider}. Continue it as if you had been the assistant.\n\n${transcript}`;
  return preserveSuffixSystemPrompt("", portedBlock);
}

function toolCallItem(
  block: Extract<AgentSnapshotBlock, { type: "tool_call" }>,
): AgentTimelineItem {
  return {
    type: "tool_call",
    callId: block.id,
    name: block.name,
    status: "completed",
    error: null,
    detail: {
      type: "unknown",
      input: block.args ?? null,
      output: null,
    },
  };
}

function turnItems(turn: AgentSnapshotTurn): AgentTimelineItem[] {
  const text = readTextBlocks(turn.blocks);
  const items: AgentTimelineItem[] = [];
  if (text) {
    if (turn.role === "user") {
      items.push({
        type: "user_message",
        text,
        ...(turn.images?.length ? { images: turn.images } : {}),
        ...(turn.attachments?.length ? { attachments: turn.attachments as AgentAttachment[] } : {}),
      });
    } else if (turn.role === "assistant") {
      items.push({ type: "assistant_message", text });
    } else {
      items.push({ type: "notification", level: "info", message: text });
    }
  } else if (turn.role === "user" && turn.images?.length) {
    // An image-only message keeps its place in the ported conversation even
    // though there is no text to show beside the bubbles.
    items.push({ type: "user_message", text: "", images: turn.images });
  }
  for (const block of turn.blocks) {
    if (block.type === "tool_call") items.push(toolCallItem(block));
  }
  return items;
}

export function buildImportedTimelineRows(
  snapshot: AgentSnapshot,
  targetProvider?: string,
): AgentTimelineRow[] {
  const rows: AgentTimelineRow[] = [];
  const fallbackTimestamp = new Date().toISOString();
  for (const turn of snapshot.turns) {
    const timestamp = turn.timestamp ?? fallbackTimestamp;
    for (const item of turnItems(turn)) {
      rows.push({ seq: rows.length + 1, timestamp, item });
    }
  }
  if (targetProvider) {
    rows.push({
      seq: rows.length + 1,
      timestamp: fallbackTimestamp,
      item: {
        type: "porting",
        status: "completed",
        fromProvider: snapshot.provider,
        toProvider: targetProvider,
      },
    });
  }
  return rows;
}

export async function importAgentSnapshot(
  input: ImportAgentSnapshotInput,
): Promise<ImportedAgentSnapshot> {
  const { snapshot, targetProvider, targetModel } = input;
  if (!targetProvider.trim()) {
    throw new AgentSnapshotTransferError("agent.invalidProvider", "Target provider is required");
  }
  if (snapshot.version !== "paseo.agent-snapshot/v1") {
    throw new AgentSnapshotTransferError(
      "agent.invalidSnapshot",
      `Unsupported agent snapshot version: ${snapshot.version}`,
    );
  }

  const timelineRows = buildImportedTimelineRows(snapshot, targetProvider);
  const systemPrompt = buildImportedSystemPrompt(snapshot);
  const portedAt = new Date().toISOString();
  const migratedFrom = {
    provider: snapshot.provider,
    agentId: snapshot.agentId,
    ...(input.sourceHost ? { host: input.sourceHost } : {}),
    portedAt,
  };
  const portedTimeline = timelineRows.map((row) => ({
    seq: row.seq,
    timestamp: row.timestamp,
    item: row.item,
  })) as StoredAgentRecord["portedTimeline"];
  const config: AgentSessionConfig = {
    provider: targetProvider,
    cwd: snapshot.cwd,
    ...(targetModel ? { model: targetModel } : {}),
    ...(snapshot.title ? { title: snapshot.title } : {}),
    ...(systemPrompt ? { systemPrompt } : {}),
  };

  let created: ManagedAgent;
  try {
    created = await input.agentManager.createAgent(config, undefined, {
      labels: {},
      timelineRows,
      timelineNextSeq: timelineRows.length + 1,
      initialTitle: snapshot.title ?? null,
      workspaceId: input.workspaceId,
      migratedFrom,
      portedTimeline: portedTimeline as AgentTimelineRow[],
    });
  } catch (error) {
    throw new AgentSnapshotTransferError(
      "agent.importFailed",
      error instanceof Error ? error.message : String(error),
    );
  }

  const record = await input.storage.get(created.id);
  if (record) {
    await input.storage.upsert({
      ...record,
      migratedFrom,
      portedTimeline,
    });
  }

  return { agentId: created.id };
}
