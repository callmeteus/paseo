import type { WorkspaceComposerAttachment } from "@/attachments/types";
import {
  buildBrowserElementAttachment,
  type ElementAttachmentInput,
} from "./annotation-attachment";

export interface PendingElementAnnotation extends ElementAttachmentInput {
  id: string;
}

export function addPendingElementAnnotation(
  queue: readonly PendingElementAnnotation[],
  annotation: PendingElementAnnotation,
): PendingElementAnnotation[] {
  return [...queue, annotation];
}

export function removePendingElementAnnotation(
  queue: readonly PendingElementAnnotation[],
  id: string,
): PendingElementAnnotation[] {
  return queue.filter((annotation) => annotation.id !== id);
}

export function clearPendingElementAnnotations(): PendingElementAnnotation[] {
  return [];
}

export function describePendingElementAnnotation(
  annotation: PendingElementAnnotation,
  index: number,
  areaLabel: string,
): string {
  const { tag, text, attributes, area } = annotation.selection;
  const className = attributes?.class?.trim().split(/\s+/)[0];
  let label = tag;
  if (area) {
    label = areaLabel;
  } else if (className) {
    label = `${tag}.${className}`;
  }
  const preview = text.trim().replace(/\s+/g, " ").slice(0, 24);
  return preview ? `${index} · ${label} “${preview}”` : `${index} · ${label}`;
}

export function buildPendingElementAttachments(
  queue: readonly ElementAttachmentInput[],
): WorkspaceComposerAttachment[] {
  return queue.map(({ selection, annotation, screenshot }) => ({
    kind: "browser_element",
    attachment: buildBrowserElementAttachment(selection, annotation, screenshot),
  }));
}
