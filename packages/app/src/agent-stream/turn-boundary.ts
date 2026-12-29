import { getAssistantReply, type StreamItem, type TimelinePosition } from "@/types/stream";

/** The daemon's timeline cursor; the row's anchor stays in the client. */
interface TimelineBoundaryCursor {
  epoch: string;
  seq: number;
}

export type AssistantTurnForkBoundary =
  | { boundaryCursor: TimelineBoundaryCursor; boundaryMessageId?: string }
  | { boundaryCursor?: undefined; boundaryMessageId: string };

export function resolveAssistantTurnForkBoundary(input: {
  items: readonly StreamItem[];
  startIndex: number;
  supportsTimelineCursor: boolean;
  nextTurnCursor?: TimelinePosition;
}): AssistantTurnForkBoundary | undefined {
  const item = input.items[input.startIndex];
  const messageId = getAssistantReply(item)?.messageId;
  const cursor = item?.timelineCursor;
  if (input.supportsTimelineCursor && cursor) {
    // A row updated in place can stay above the next prompt while its seq advances past it.
    // The daemon accepts only seqEnd, so anchorSeq cannot pin the original snapshot.
    const next = input.nextTurnCursor;
    if (next) {
      const crossesBoundary = next.epoch !== cursor.epoch || cursor.seq >= next.anchorSeq;
      if (crossesBoundary) return undefined;
    }
    return {
      boundaryCursor: { epoch: cursor.epoch, seq: cursor.seq },
      ...(messageId ? { boundaryMessageId: messageId } : {}),
    };
  }
  return messageId ? { boundaryMessageId: messageId } : undefined;
}

/**
 * Fork from just after this user message: include the prompt and everything
 * before it in the attachment; the server trims at this user row by message id.
 */
export function resolveUserMessageForkBoundary(input: {
  items: readonly StreamItem[];
  userIndex: number;
  supportsTimelineCursor: boolean;
}): AssistantTurnForkBoundary | undefined {
  const item = input.items[input.userIndex];
  if (item?.kind !== "user_message") {
    return undefined;
  }
  if (input.supportsTimelineCursor && item.timelineCursor) {
    return {
      boundaryCursor: item.timelineCursor,
      ...(item.messageId ? { boundaryMessageId: item.messageId } : {}),
    };
  }
  return item.messageId ? { boundaryMessageId: item.messageId } : undefined;
}
