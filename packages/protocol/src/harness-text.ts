/**
 * Cursor (and similar harnesses) inject bookkeeping as user turns: a timestamp,
 * a `<system_notification>` for background-task completion, and a `<user_query>`
 * that tells the model to summarize. The IDE hides those; the live ACP echo and
 * imported transcripts must too, or the chat fills with XML.
 */

const TIMESTAMP_BLOCK = /<timestamp>[\s\S]*?<\/timestamp>\s*/gu;
const SYSTEM_NOTIFICATION_BLOCK = /<system_notification>[\s\S]*?<\/system_notification>\s*/gu;
const TASK_FINISHED_USER_QUERY =
  /<user_query>\s*Briefly inform the user about the task result[\s\S]*?<\/user_query>\s*/gu;
const USER_QUERY_WRAP = /^<user_query>\s*([\s\S]*?)\s*<\/user_query>\s*$/u;
const TASK_FINISHED_INSTRUCTION = /^Briefly inform the user about the task result\b/u;

function hasHarnessMarkup(text: string): boolean {
  return (
    text.includes("<timestamp>") ||
    text.includes("<system_notification>") ||
    text.includes("<user_query>")
  );
}

function unwrapUserQuery(text: string): string {
  const match = USER_QUERY_WRAP.exec(text);
  const inner = match?.[1];
  return inner === undefined ? text : inner.trim();
}

/**
 * Visible text after dropping harness bookkeeping. `null` means the chunk was
 * only a notification (or an incomplete dump still streaming). Unchanged text
 * is returned as-is, including its whitespace.
 */
export function stripHarnessSystemNotification(text: string): string | null {
  if (!hasHarnessMarkup(text)) {
    return text;
  }
  const stripped = unwrapUserQuery(
    text
      .replace(TIMESTAMP_BLOCK, "")
      .replace(SYSTEM_NOTIFICATION_BLOCK, "")
      .replace(TASK_FINISHED_USER_QUERY, "")
      .trim(),
  );
  if (!stripped || TASK_FINISHED_INSTRUCTION.test(stripped)) {
    return null;
  }
  if (
    stripped.startsWith("<timestamp>") ||
    stripped.startsWith("<system_notification>") ||
    stripped.startsWith("<user_query>")
  ) {
    return null;
  }
  return stripped;
}

export function isHarnessSystemNotificationText(text: string): boolean {
  return hasHarnessMarkup(text) && stripHarnessSystemNotification(text) === null;
}
