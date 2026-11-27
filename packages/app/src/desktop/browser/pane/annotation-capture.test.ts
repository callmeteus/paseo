import { afterEach, describe, expect, it, vi } from "vitest";
import type { AttachmentMetadata } from "@/attachments/types";
import type { BrowserElementSelection } from "./element-selector.electron";
import {
  ANNOTATION_CAPTURE_TIMEOUT_MS,
  beginAnnotationCapture,
  clearAnnotationCaptureIfCurrent,
  EMPTY_ANNOTATION_CAPTURE_STATE,
  noteAnnotationCapture,
  resolveAnnotationScreenshot,
} from "./annotation-capture";

const selection: BrowserElementSelection = {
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
};

function makeScreenshot(id: string): AttachmentMetadata {
  return {
    id,
    mimeType: "image/png",
    storageType: "inline",
    storageKey: id,
    createdAt: 0,
  };
}

afterEach(function () {
  vi.useRealTimers();
});

describe("annotation screenshot capture", () => {
  it("ignores a capture result that resolves after a newer selection", async () => {
    const firstScreenshot = makeScreenshot("first-shot");
    const secondScreenshot = makeScreenshot("second-shot");
    let resolveFirst: (value: AttachmentMetadata | undefined) => void = () => undefined;
    const firstPromise = new Promise<AttachmentMetadata | undefined>(function (resolve) {
      resolveFirst = resolve;
    });
    const first = beginAnnotationCapture({ id: "first", selection, promise: firstPromise });
    const second = beginAnnotationCapture({
      id: "second",
      selection,
      promise: Promise.resolve(secondScreenshot),
    });

    expect(noteAnnotationCapture(first, "first", firstScreenshot).resolved).toBe(firstScreenshot);
    expect(noteAnnotationCapture(second, "first", firstScreenshot)).toBe(second);
    resolveFirst(firstScreenshot);
    await firstPromise;

    expect(await resolveAnnotationScreenshot(second, "first")).toBeUndefined();
    expect(await resolveAnnotationScreenshot(second, "second")).toBe(secondScreenshot);
  });

  it("awaits the pending capture when submit happens before it resolves", async () => {
    const screenshot = makeScreenshot("shot");
    let resolveCapture: (value: AttachmentMetadata | undefined) => void = () => undefined;
    const promise = new Promise<AttachmentMetadata | undefined>(function (resolve) {
      resolveCapture = resolve;
    });
    const state = beginAnnotationCapture({ id: "capture", selection, promise });

    const submitted = resolveAnnotationScreenshot(state, "capture");
    resolveCapture(screenshot);

    await expect(submitted).resolves.toBe(screenshot);
  });

  it("submits without the screenshot when the capture times out", async () => {
    vi.useFakeTimers();
    const state = beginAnnotationCapture({
      id: "capture",
      selection,
      promise: new Promise<AttachmentMetadata | undefined>(() => undefined),
    });

    const submitted = resolveAnnotationScreenshot(state, "capture");
    vi.advanceTimersByTime(ANNOTATION_CAPTURE_TIMEOUT_MS);

    await expect(submitted).resolves.toBeUndefined();
  });

  it("does not clear a newer capture when an older one finishes", () => {
    const newer = beginAnnotationCapture({
      id: "newer",
      selection,
      promise: Promise.resolve(undefined),
    });

    expect(clearAnnotationCaptureIfCurrent(newer, "older")).toBe(newer);
    expect(clearAnnotationCaptureIfCurrent(newer, "newer")).toEqual(EMPTY_ANNOTATION_CAPTURE_STATE);
  });
});
