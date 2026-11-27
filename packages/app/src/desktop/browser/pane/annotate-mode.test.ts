import { describe, expect, it } from "vitest";
import {
  annotateModeReducer,
  INITIAL_ANNOTATE_MODE_STATE,
  type AnnotateModeEvent,
  type AnnotateModeState,
} from "./annotate-mode";

function run(...events: AnnotateModeEvent[]): AnnotateModeState {
  return events.reduce(annotateModeReducer, INITIAL_ANNOTATE_MODE_STATE);
}

describe("annotate mode", () => {
  it("toggles annotate mode on and off", () => {
    const on = run({ type: "toggle-annotate" });
    expect(on.annotateMode).toBe(true);
    expect(on.selectorInstalled).toBe(true);
    expect(on.selectorKind).toBe("annotate");
    expect(on.selectorGeneration).toBe(1);

    const off = annotateModeReducer(on, { type: "toggle-annotate" });
    expect(off.annotateMode).toBe(false);
    expect(off.selectorInstalled).toBe(false);
    expect(off.selectorKind).toBeNull();
  });

  it("keeps the card pending after a pick and re-arms on submit", () => {
    const picked = run({ type: "toggle-annotate" }, { type: "selection", kind: "annotate" });
    expect(picked.annotateMode).toBe(true);
    expect(picked.cardPending).toBe(true);
    expect(picked.selectorInstalled).toBe(false);

    const submitted = annotateModeReducer(picked, { type: "submit" });
    expect(submitted.annotateMode).toBe(true);
    expect(submitted.cardPending).toBe(false);
    expect(submitted.selectorInstalled).toBe(true);
    expect(submitted.selectorGeneration).toBe(picked.selectorGeneration + 1);
  });

  it("re-arms after cancelling a card", () => {
    const picked = run({ type: "toggle-annotate" }, { type: "selection", kind: "annotate" });
    const cancelled = annotateModeReducer(picked, { type: "cancel-card" });

    expect(cancelled.annotateMode).toBe(true);
    expect(cancelled.cardPending).toBe(false);
    expect(cancelled.selectorInstalled).toBe(true);
    expect(cancelled.selectorGeneration).toBe(picked.selectorGeneration + 1);
  });

  it("Escape with a card only closes the card, without one it turns the mode off", () => {
    const picked = run({ type: "toggle-annotate" }, { type: "selection", kind: "annotate" });
    const cardClosed = annotateModeReducer(picked, { type: "escape" });
    expect(cardClosed.annotateMode).toBe(true);
    expect(cardClosed.cardPending).toBe(false);
    expect(cardClosed.selectorInstalled).toBe(true);

    const modeOff = annotateModeReducer(cardClosed, { type: "escape" });
    expect(modeOff.annotateMode).toBe(false);
    expect(modeOff.selectorInstalled).toBe(false);
  });

  it("re-arms after a selector timeout instead of ending the mode", () => {
    const armed = run({ type: "toggle-annotate" });
    const rearmed = annotateModeReducer(armed, { type: "timeout" });

    expect(rearmed.annotateMode).toBe(true);
    expect(rearmed.selectorInstalled).toBe(true);
    expect(rearmed.selectorKind).toBe("annotate");
    expect(rearmed.selectorGeneration).toBe(armed.selectorGeneration + 1);
  });

  it("keeps the mode across navigation and re-arms when the page is ready", () => {
    const navigating = run({ type: "toggle-annotate" }, { type: "navigation" });
    expect(navigating.annotateMode).toBe(true);
    expect(navigating.selectorInstalled).toBe(false);
    expect(navigating.cardPending).toBe(false);

    const ready = annotateModeReducer(navigating, { type: "page-ready" });
    expect(ready.annotateMode).toBe(true);
    expect(ready.selectorInstalled).toBe(true);
    expect(ready.selectorGeneration).toBe(navigating.selectorGeneration + 1);
  });

  it("keeps screenshot mode one-shot and restores annotate mode afterwards", () => {
    const screenshot = run({ type: "toggle-annotate" }, { type: "start-screenshot" });
    expect(screenshot.selectorKind).toBe("screenshot");

    const restored = annotateModeReducer(screenshot, { type: "selection", kind: "screenshot" });
    expect(restored.annotateMode).toBe(true);
    expect(restored.selectorKind).toBe("annotate");
    expect(restored.selectorInstalled).toBe(true);

    const standalone = run({ type: "start-screenshot" }, { type: "selection", kind: "screenshot" });
    expect(standalone.annotateMode).toBe(false);
    expect(standalone.selectorInstalled).toBe(false);
  });

  it("turning the mode off from the hint bar clears a pending card", () => {
    const picked = run({ type: "toggle-annotate" }, { type: "selection", kind: "annotate" });
    const off = annotateModeReducer(picked, { type: "turn-off" });

    expect(off.annotateMode).toBe(false);
    expect(off.cardPending).toBe(false);
    expect(off.selectorInstalled).toBe(false);
  });
});
