import { stripHarnessSystemNotification } from "@getpaseo/protocol/harness-text";
import type { StreamItem } from "@/types/stream";

export function presentStreamItem(item: StreamItem): StreamItem | null {
  if (item.kind !== "user_message" && item.kind !== "assistant_message") {
    return item;
  }
  const visible = stripHarnessSystemNotification(item.text);
  if (visible === null) {
    return null;
  }
  if (visible === item.text) {
    return item;
  }
  return { ...item, text: visible };
}

export function presentStreamItems(items: StreamItem[]): StreamItem[] {
  const presented: StreamItem[] = [];
  for (const item of items) {
    const next = presentStreamItem(item);
    if (next) {
      presented.push(next);
    }
  }
  return presented;
}
