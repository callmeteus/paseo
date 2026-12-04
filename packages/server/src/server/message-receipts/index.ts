import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { SYSTEM_ERROR_PREFIX } from "@getpaseo/protocol/provider-error";
import { z } from "zod";
import { writeJsonFileAtomic } from "../atomic-file.js";

const ReceiptSchema = z.object({
  fingerprint: z.string(),
  state: z.enum(["pending", "completed"]),
  agentId: z.string(),
});
interface SendMessageInput {
  agentId: string;
  messageId: string;
  request: unknown;
  /**
   * Delivers the message. It awaits `beforeDispatch` immediately before the provider can receive
   * the message; a failure before that call proves nothing was submitted and leaves no receipt.
   */
  send: (beforeDispatch: () => Promise<void>) => Promise<void>;
}

export type DeliveredProbe = (agentId: string, messageId: string) => Promise<boolean> | boolean;

interface ReceiptTimelineRow {
  item: { type: string; text?: string; clientMessageId?: string };
}

/**
 * The error card's retry resends the failed prompt under its original client id so the
 * timeline rewinds instead of appending a second copy. A completed receipt would swallow
 * that click. Redrive only when that prompt is still the latest one and the turn ended
 * in a system error.
 */
export function failedTurnReceiptShouldRedrive(
  rows: readonly ReceiptTimelineRow[],
  messageId: string,
): boolean {
  const index = rows.findIndex(
    (row) => row.item.type === "user_message" && row.item.clientMessageId === messageId,
  );
  if (index < 0) return false;
  const after = rows.slice(index + 1);
  if (after.some((row) => row.item.type === "user_message")) return false;
  return after.some(
    (row) =>
      row.item.type === "assistant_message" &&
      typeof row.item.text === "string" &&
      row.item.text.startsWith(SYSTEM_ERROR_PREFIX),
  );
}

/** Owns message delivery receipts; creation is owned by CreationService. */
export class MessageReceipts {
  private readonly pending = new Map<string, Promise<void>>();
  constructor(
    private readonly directory: string,
    /** Resolves an ambiguous pending receipt when the prompt is already in the agent's timeline. */
    private readonly hasDelivered?: DeliveredProbe,
    /** A completed receipt still delivers again when the failed turn is what the user is retrying. */
    private readonly shouldRedrive?: DeliveredProbe,
  ) {}

  send(input: SendMessageInput): Promise<void> {
    // Preserve the existing on-disk identity and shape across daemon upgrades.
    const key = digest(["send", input.agentId, input.messageId]);
    const previous = this.pending.get(key);
    const result = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(() =>
      this.sendOnce(key, input),
    );
    this.pending.set(key, result);
    void result
      .finally(() => {
        if (this.pending.get(key) === result) this.pending.delete(key);
      })
      .catch(() => undefined);
    return result;
  }

  private async sendOnce(key: string, input: SendMessageInput): Promise<void> {
    const file = path.join(this.directory, `${key}.json`);
    const fingerprint = digest(input.request);
    const existing = await readReceipt(file);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new Error("agent_request_key_conflict");
      if (existing.state === "completed") {
        if (!this.shouldRedrive || !(await this.shouldRedrive(input.agentId, input.messageId))) {
          return;
        }
        await rm(file, { force: true });
      } else {
        // The prompt reached the timeline but the completion write was lost, e.g. to a restart.
        // Treat it as delivered so a retry does not block the chat or duplicate the prompt.
        if (this.hasDelivered && (await this.hasDelivered(input.agentId, input.messageId))) {
          await writeJsonFileAtomic(file, { ...existing, state: "completed" });
          return;
        }
        // A provider may have accepted the message before its receipt was committed.
        throw new Error("agent_request_outcome_unknown");
      }
    }
    const receipt = { fingerprint, agentId: input.agentId };
    let pending: Promise<void> | null = null;
    await input.send(() => {
      pending ??= writeJsonFileAtomic(file, { ...receipt, state: "pending" });
      return pending;
    });
    await writeJsonFileAtomic(file, { ...receipt, state: "completed" });
  }
}

async function readReceipt(file: string): Promise<z.infer<typeof ReceiptSchema> | null> {
  try {
    return ReceiptSchema.parse(JSON.parse(await readFile(file, "utf8")));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

function digest(value: unknown): string {
  return createHash("sha256")
    .update(
      JSON.stringify(value, (_key, candidate: unknown) => {
        if (candidate !== null && typeof candidate === "object" && !Array.isArray(candidate)) {
          return Object.fromEntries(
            Object.entries(candidate).sort(([a], [b]) => a.localeCompare(b)),
          );
        }
        return candidate;
      }),
    )
    .digest("hex");
}
