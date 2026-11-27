import { describe, expect, it } from "vitest";
import type { AttachmentMetadata } from "@/attachments/types";
import type { BrowserElementSelection } from "./element-selector.electron";
import {
  addPendingElementAnnotation,
  buildPendingElementAttachments,
  clearPendingElementAnnotations,
  removePendingElementAnnotation,
  type PendingElementAnnotation,
} from "./annotation-queue";

function makeSelection(overrides: Partial<BrowserElementSelection> = {}): BrowserElementSelection {
  return {
    url: "https://example.com",
    selector: "div.item",
    tag: "div",
    text: "Row",
    outerHTML: '<div class="item">Row</div>',
    computedStyles: {},
    boundingRect: { x: 1, y: 2, width: 30, height: 40 },
    reactSource: null,
    parentChain: [],
    children: [],
    ...overrides,
  };
}

function makeScreenshot(id: string): AttachmentMetadata {
  return {
    id,
    mimeType: "image/png",
    storageType: "inline",
    storageKey: id,
    createdAt: 0,
  };
}

function makePending(
  id: string,
  overrides: Partial<BrowserElementSelection> = {},
  screenshot?: AttachmentMetadata,
): PendingElementAnnotation {
  return {
    id,
    selection: makeSelection(overrides),
    annotation: { comment: `note ${id}` },
    ...(screenshot ? { screenshot } : {}),
  };
}

describe("annotation queue", () => {
  it("adds, removes and clears queued annotations", () => {
    const first = makePending("a");
    const second = makePending("b");
    const queue = addPendingElementAnnotation(addPendingElementAnnotation([], first), second);

    expect(queue.map((item) => item.id)).toEqual(["a", "b"]);
    expect(removePendingElementAnnotation(queue, "a").map((item) => item.id)).toEqual(["b"]);
    expect(removePendingElementAnnotation(queue, "missing")).toEqual(queue);
    expect(clearPendingElementAnnotations()).toEqual([]);
  });

  it("sends queued annotations in order with their screenshots", () => {
    const firstScreenshot = makeScreenshot("shot-a");
    const secondScreenshot = makeScreenshot("shot-b");
    const queue = [
      makePending("a", { selector: "div.first" }, firstScreenshot),
      makePending("b", { selector: "div.second" }, secondScreenshot),
    ];

    const attachments = buildPendingElementAttachments(queue);

    expect(attachments).toHaveLength(2);
    expect(attachments.map((item) => item.kind)).toEqual(["browser_element", "browser_element"]);
    if (attachments[0]?.kind !== "browser_element" || attachments[1]?.kind !== "browser_element") {
      throw new Error("expected browser element attachments");
    }
    expect(attachments[0].attachment.selector).toBe("div.first");
    expect(attachments[0].attachment.screenshot).toBe(firstScreenshot);
    expect(attachments[1].attachment.selector).toBe("div.second");
    expect(attachments[1].attachment.screenshot).toBe(secondScreenshot);
    expect(attachments[0].attachment.formatted).toContain("feedback: note a");
  });

  it("marks area attachments and includes the area line in the formatted text", () => {
    const queue = [
      makePending("area", {
        area: true,
        selector: "div.area",
        boundingRect: { x: 10, y: 20, width: 300, height: 150 },
      }),
    ];

    const attachments = buildPendingElementAttachments(queue);
    const attachment = attachments[0];
    if (attachment?.kind !== "browser_element") {
      throw new Error("expected browser element attachment");
    }

    expect(attachment.attachment.area).toBe(true);
    expect(attachment.attachment.formatted).toContain("  area: 300x150 at 10,20");

    const elementAttachments = buildPendingElementAttachments([makePending("element")]);
    const element = elementAttachments[0];
    if (element?.kind !== "browser_element") {
      throw new Error("expected browser element attachment");
    }
    expect(element.attachment.area).toBeUndefined();
    expect(element.attachment.formatted).not.toContain("  area:");
  });
});
