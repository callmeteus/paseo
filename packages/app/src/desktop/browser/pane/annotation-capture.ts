import type { AttachmentMetadata } from "@/attachments/types";
import type { BrowserElementSelection } from "./element-selector.electron";

export const ANNOTATION_CAPTURE_TIMEOUT_MS = 3000;

export interface AnnotationCapture {
  id: string;
  promise: Promise<AttachmentMetadata | undefined>;
  selection: BrowserElementSelection;
}

export interface AnnotationCaptureState {
  current: AnnotationCapture | null;
  resolvedId: string | null;
  resolved: AttachmentMetadata | undefined;
}

export const EMPTY_ANNOTATION_CAPTURE_STATE: AnnotationCaptureState = {
  current: null,
  resolvedId: null,
  resolved: undefined,
};

export function beginAnnotationCapture(capture: AnnotationCapture): AnnotationCaptureState {
  return { current: capture, resolvedId: null, resolved: undefined };
}

export function noteAnnotationCapture(
  state: AnnotationCaptureState,
  id: string,
  screenshot: AttachmentMetadata | undefined,
): AnnotationCaptureState {
  if (state.current?.id !== id) {
    return state;
  }
  return { ...state, resolvedId: id, resolved: screenshot };
}

export function clearAnnotationCapture(): AnnotationCaptureState {
  return EMPTY_ANNOTATION_CAPTURE_STATE;
}

export function clearAnnotationCaptureIfCurrent(
  state: AnnotationCaptureState,
  id: string | null,
): AnnotationCaptureState {
  if (state.current?.id !== id) {
    return state;
  }
  return EMPTY_ANNOTATION_CAPTURE_STATE;
}

function resolveWithTimeout(
  promise: Promise<AttachmentMetadata | undefined>,
  timeoutMs: number,
): Promise<AttachmentMetadata | undefined> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>(function (resolve) {
    timeoutId = setTimeout(function () {
      resolve(undefined);
    }, timeoutMs);
  });
  return Promise.race([
    promise.catch(function () {
      return undefined;
    }),
    timeout,
  ]).finally(function () {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  });
}

export async function settleAnnotationCapture(
  state: AnnotationCaptureState,
  id: string | null,
  timeoutMs: number = ANNOTATION_CAPTURE_TIMEOUT_MS,
): Promise<AttachmentMetadata | undefined> {
  const capture = state.current;
  if (!capture || capture.id !== id) {
    return undefined;
  }
  if (state.resolvedId === id) {
    return state.resolved;
  }
  return await resolveWithTimeout(capture.promise, timeoutMs);
}

export async function resolveAnnotationScreenshot(
  state: AnnotationCaptureState,
  id: string | null,
  timeoutMs: number = ANNOTATION_CAPTURE_TIMEOUT_MS,
): Promise<AttachmentMetadata | undefined> {
  return await settleAnnotationCapture(state, id, timeoutMs);
}

/** Runs `onSettled` only once the capture is done, so highlights stay out of screenshots. */
export function watchAnnotationCaptureSettled(input: {
  state: AnnotationCaptureState;
  id: string;
  onSettled: () => void;
  isCurrent?: () => boolean;
  timeoutMs?: number;
}): () => void {
  let active = true;
  void settleAnnotationCapture(input.state, input.id, input.timeoutMs).then(function () {
    if (active && (!input.isCurrent || input.isCurrent())) {
      input.onSettled();
    }
    return undefined;
  });
  return function () {
    active = false;
  };
}
