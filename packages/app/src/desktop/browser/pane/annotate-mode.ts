export type BrowserSelectorKind = "annotate" | "screenshot";

export interface AnnotateModeState {
  annotateMode: boolean;
  cardPending: boolean;
  selectorInstalled: boolean;
  selectorKind: BrowserSelectorKind | null;
  /** Bumped whenever the selector must be (re)installed in the guest page. */
  selectorGeneration: number;
}

export const INITIAL_ANNOTATE_MODE_STATE: AnnotateModeState = {
  annotateMode: false,
  cardPending: false,
  selectorInstalled: false,
  selectorKind: null,
  selectorGeneration: 0,
};

export type AnnotateModeEvent =
  | { type: "cancel-card" }
  | { type: "cancel-selector" }
  | { type: "escape" }
  | { type: "navigation" }
  | { type: "page-ready" }
  | { type: "selection"; kind: BrowserSelectorKind }
  | { type: "start-failed" }
  | { type: "start-screenshot" }
  | { type: "submit" }
  | { type: "timeout" }
  | { type: "toggle-annotate" }
  | { type: "turn-off" };

function idle(state: AnnotateModeState): AnnotateModeState {
  return { ...INITIAL_ANNOTATE_MODE_STATE, selectorGeneration: state.selectorGeneration };
}

function rearmAnnotate(state: AnnotateModeState): AnnotateModeState {
  if (!state.annotateMode) {
    return idle(state);
  }
  return {
    annotateMode: true,
    cardPending: false,
    selectorInstalled: true,
    selectorKind: "annotate",
    selectorGeneration: state.selectorGeneration + 1,
  };
}

export function annotateModeReducer(
  state: AnnotateModeState,
  event: AnnotateModeEvent,
): AnnotateModeState {
  switch (event.type) {
    case "toggle-annotate":
      return state.annotateMode ? idle(state) : rearmAnnotate({ ...state, annotateMode: true });
    case "turn-off":
      return idle(state);
    case "start-screenshot":
      return {
        ...state,
        cardPending: false,
        selectorInstalled: true,
        selectorKind: "screenshot",
        selectorGeneration: state.selectorGeneration + 1,
      };
    case "cancel-selector":
      return rearmAnnotate(state);
    case "selection":
      if (event.kind === "annotate") {
        return {
          ...state,
          cardPending: true,
          selectorInstalled: false,
          selectorKind: "annotate",
        };
      }
      return rearmAnnotate(state);
    case "submit":
    case "cancel-card":
      return rearmAnnotate(state);
    case "escape":
      if (state.cardPending) {
        return rearmAnnotate(state);
      }
      return idle(state);
    case "timeout":
      return rearmAnnotate(state);
    case "navigation":
      return {
        ...state,
        cardPending: false,
        selectorInstalled: false,
        selectorKind: null,
      };
    case "page-ready":
      return rearmAnnotate(state);
    case "start-failed":
      return {
        ...state,
        cardPending: false,
        selectorInstalled: false,
        selectorKind: null,
      };
  }
}
