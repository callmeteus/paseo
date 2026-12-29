import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { usePanelStore } from "@/stores/panel-store";

const TAB_ACTIVATION_GUARD_MS = 500;
let guardedTabId: string | null = null;
let guardUntil = 0;

/**
 * The click that creates a tab can fall through onto the tab that was underneath
 * the menu. Until this expires, only `tabId` may be revealed.
 */
export function guardTabActivation(tabId: string): void {
  guardedTabId = tabId;
  guardUntil = Date.now() + TAB_ACTIVATION_GUARD_MS;
}

export function clearTabActivationGuard(): void {
  guardedTabId = null;
  guardUntil = 0;
}

function isForeignTabActivation(tabId: string): boolean {
  return Date.now() < guardUntil && tabId !== guardedTabId;
}

/**
 * What the app's overlays (a phone's Explorer and agent list, the touch agent list) do when a
 * workspace is arranged. There is one of each, over whatever screen the user is on. `follow` moves
 * them so the change can be seen. `keep` leaves them as they are, for a workspace that is not the
 * one on screen.
 */
export type AppOverlays = "follow" | "keep";

/** Reveals the actual destination after placement and deduplication, including existing tabs. */
export function revealWorkspaceTab(
  workspaceKey: string,
  tabId: string | null,
  { overlays = "follow" }: { overlays?: AppOverlays } = {},
): string | null {
  if (!tabId || isForeignTabActivation(tabId)) return null;
  const store = useWorkspaceLayoutStore.getState();
  const destination = store.getTabDestination(workspaceKey, tabId);
  // Opening a sheet already reveals it, preserving the surface underneath.
  if (!destination) return null;
  if (destination.kind === "sheet") return tabId;
  store.focusTab(workspaceKey, tabId);
  if (overlays === "keep") return tabId;
  const panels = usePanelStore.getState();
  if (store.layoutMode === "compact" && destination.host === "explorer") {
    panels.showMobileFileExplorer();
  } else {
    panels.showMobileAgent();
  }
  return tabId;
}
