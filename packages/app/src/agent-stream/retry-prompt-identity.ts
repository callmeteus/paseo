import { generateMessageId } from "@/types/stream";

/**
 * A retry of a prompt that is still in the chat must reuse that row's identity.
 * A new id would append a second copy even though the model never answered.
 */
export function retryMessageIdForPrompt(
  text: string,
  lastUser?: { text: string; clientMessageId?: string } | null,
): string {
  if (lastUser?.clientMessageId && lastUser.text === text) return lastUser.clientMessageId;
  return generateMessageId();
}
