import type { WorkspaceDescriptor } from "@/stores/session-store";
import { memoizeOnSessionMaps } from "./memoize-on-session-maps";

export type MenuAttentionTone = "needs_input" | "failed" | "attention";

export interface MenuAttentionSummary {
  count: number;
  tone: MenuAttentionTone | null;
  running: boolean;
}

export interface MenuAttentionSummaryOptions {
  /** Count background workspaces too, as the sidebar shows them while Show background is on. */
  showBackground?: boolean;
}

interface WorkspaceStatusSession {
  workspaces: ReadonlyMap<string, WorkspaceDescriptor>;
}

interface WorkspaceStatusSource {
  sessions: Record<string, WorkspaceStatusSession | undefined>;
}

const EMPTY_MENU_ATTENTION_SUMMARY: MenuAttentionSummary = {
  count: 0,
  tone: null,
  running: false,
};

function isCountedWorkspaceStatus(
  status: WorkspaceDescriptor["status"],
): status is MenuAttentionTone {
  return status === "needs_input" || status === "failed" || status === "attention";
}

function moreUrgentTone(
  current: MenuAttentionTone | null,
  next: MenuAttentionTone,
): MenuAttentionTone {
  if (current === "needs_input" || next === "needs_input") {
    return "needs_input";
  }
  if (current === "failed" || next === "failed") {
    return "failed";
  }
  return "attention";
}

/**
 * The menu button only needs a count, a tone, and whether anything is running, so derive those
 * here instead of materialising every workspace on every store write.
 */
export function selectMenuAttentionSummary(
  state: WorkspaceStatusSource,
  options: MenuAttentionSummaryOptions = {},
): MenuAttentionSummary {
  let count = 0;
  let tone: MenuAttentionTone | null = null;
  let running = false;

  for (const session of Object.values(state.sessions)) {
    if (!session) continue;
    for (const workspace of session.workspaces.values()) {
      if (workspace.background && !options.showBackground) continue;
      if (workspace.status === "running") {
        running = true;
        continue;
      }
      if (!isCountedWorkspaceStatus(workspace.status)) continue;
      count += 1;
      tone = moreUrgentTone(tone, workspace.status);
    }
  }

  if (count === 0 && !running) {
    return EMPTY_MENU_ATTENTION_SUMMARY;
  }
  return { count, tone, running };
}

/** A session-store selector for the menu badge that recounts only when a workspace map changes. */
export function createMenuAttentionSummarySelector(
  options: MenuAttentionSummaryOptions = {},
): (state: WorkspaceStatusSource) => MenuAttentionSummary {
  return memoizeOnSessionMaps<WorkspaceStatusSession, WorkspaceStatusSource, MenuAttentionSummary>(
    (session) => [session.workspaces],
    (state) => selectMenuAttentionSummary(state, options),
  );
}
