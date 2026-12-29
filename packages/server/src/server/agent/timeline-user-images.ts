import { readFile } from "node:fs/promises";

import type { UploadedImage } from "@getpaseo/protocol/agent-types";

export type TimelineUserImage = { mimeType: string; data: string } | UploadedImage;

/** Snapshot and ported-prompt carriers need inline bytes. Uploaded images keep a daemon path. */
export async function inlineTimelineUserImage(
  image: TimelineUserImage,
): Promise<{ mimeType: string; data: string } | null> {
  if ("data" in image) {
    return { mimeType: image.mimeType, data: image.data };
  }
  try {
    return { mimeType: image.mimeType, data: (await readFile(image.path)).toString("base64") };
  } catch {
    return null;
  }
}

export async function inlineTimelineUserImages(
  images: readonly TimelineUserImage[] | undefined,
): Promise<Array<{ mimeType: string; data: string }>> {
  if (!images?.length) return [];
  const resolved: Array<{ mimeType: string; data: string }> = [];
  for (const image of images) {
    const inline = await inlineTimelineUserImage(image);
    if (inline) resolved.push(inline);
  }
  return resolved;
}
