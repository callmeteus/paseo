import type {
  AgentPromptContentBlock,
  AgentPromptInput,
  AgentTimelineItem,
} from "./agent-sdk-types.js";
import type { AgentTimelineRow } from "./agent-timeline-store-types.js";
import { inlineTimelineUserImages } from "./timeline-user-images.js";

/**
 * A provider session starts empty when a chat is ported to another provider: the
 * conversation crosses as a transcript in the system prompt, and only images need
 * a carrier a system prompt cannot be. They ride the first prompt instead.
 */
const MAX_PORTED_IMAGES_ON_FIRST_PROMPT = 8;

/**
 * Images a ported conversation shared, in conversation order. The cap keeps the
 * most recent ones: a chat with dozens of screenshots must not turn its first
 * prompt into a giant request.
 */
export async function collectPortedImages(
  rows: readonly AgentTimelineRow[] | undefined,
): Promise<Array<{ mimeType: string; data: string }>> {
  if (!rows) return [];
  const images: Array<{ mimeType: string; data: string }> = [];
  for (const row of rows) {
    const item: AgentTimelineItem = row.item;
    if (item.type === "user_message" && item.images?.length) {
      images.push(...(await inlineTimelineUserImages(item.images)));
    }
  }
  return images.length > MAX_PORTED_IMAGES_ON_FIRST_PROMPT
    ? images.slice(-MAX_PORTED_IMAGES_ON_FIRST_PROMPT)
    : images;
}

export interface PortedImagesAgent {
  /**
   * True while the target provider session has never started for this ported
   * agent; see ManagedAgentBase. Once a turn ran, the images are already in the
   * provider's history and must not be sent again.
   */
  pendingPortedImages?: boolean;
  /** Rows of the source conversation, written when the chat was ported. */
  portedTimeline?: AgentTimelineRow[];
}

function isPlainTextBlock(block: AgentPromptContentBlock): boolean {
  return block.type === "text" && !("mimeType" in block);
}

/**
 * The provider-facing first prompt of a ported chat: the caller's prompt with the
 * ported conversation's images attached. Agents whose images were already
 * delivered (or chats that were never ported) pass through unchanged, so the
 * images reach the provider exactly once, on the turn that creates the session.
 */
export async function promptWithPortedImages(
  agent: PortedImagesAgent,
  prompt: AgentPromptInput,
): Promise<AgentPromptInput> {
  if (!agent.pendingPortedImages) return prompt;
  const images = await collectPortedImages(agent.portedTimeline);
  if (images.length === 0) return prompt;
  const imageBlocks: AgentPromptContentBlock[] = images.map((image) => ({
    type: "image",
    data: image.data,
    mimeType: image.mimeType,
  }));
  if (typeof prompt === "string") {
    const text = prompt.trim();
    return text ? [{ type: "text", text }, ...imageBlocks] : imageBlocks;
  }
  const blocks = [...prompt];
  const firstTextIndex = blocks.findIndex(isPlainTextBlock);
  const insertAt = firstTextIndex >= 0 ? firstTextIndex + 1 : 0;
  blocks.splice(insertAt, 0, ...imageBlocks);
  return blocks;
}
