import { useCallback, useMemo, type ReactNode } from "react";
import { useIsCompactFormFactor } from "@/constants/layout";
import { WorkspaceActivityRail } from "@/screens/workspace/activity-rail";
import { useDesktopFocusMode } from "@/screens/workspace/use-desktop-focus-mode";
import type { WorkspaceScreenState } from "@/screens/workspace/use-workspace-screen-state";
import {
  resolveActiveActivityRailEntry,
  resolveActivityRailActivation,
  resolveActivityRailContextLabel,
  resolveActivityRailEntries,
  resolveActivityRailPresentation,
  workspaceMiddleHasEditorTab,
  workspaceMiddleTabKinds,
  workspaceSidebarIsEmpty,
  type ActivityRailEntryId,
} from "@/screens/workspace/workspace-chrome-model";
import { selectIsAgentListOpen, usePanelStore } from "@/stores/panel-store";
import {
  collectAllPanes,
  findPaneById,
  selectExplorerSidebarPaneId,
  useWorkspaceLayoutStore,
} from "@/stores/workspace-layout-store";
import { useWorkspaceRef, useWorkspaceScreenModel } from "@/workspace/context";
import { useIsExplorerSidebarOpen } from "@/workspace-tabs/explorer-sidebar";

/**
 * Desktop activity rail and empty-sidebar canvas. Compact layouts keep the same
 * destinations on the header and explorer, so this chrome stays hidden there.
 */
export function useWorkspaceActivityChrome(screen: WorkspaceScreenState): {
  rail: ReactNode;
  canvas: ReactNode;
} {
  const { key: workspaceKey } = useWorkspaceRef();
  const { commands } = useWorkspaceScreenModel();
  const isMobile = useIsCompactFormFactor();
  const desktopFocusModeEnabled = useDesktopFocusMode();
  const desktopSidebarOpen = usePanelStore((state) =>
    selectIsAgentListOpen(state, { isCompact: isMobile }),
  );
  const isExplorerSidebarShowing = useIsExplorerSidebarOpen({
    isCompact: isMobile,
    workspaceKey,
  });
  const explorerSidebarPaneId = useWorkspaceLayoutStore((state) =>
    selectExplorerSidebarPaneId(state, workspaceKey),
  );
  const { layoutTabs, focusedPane, headerFields } = screen;
  const { workspaceLayout, uiTabs } = layoutTabs;
  const showCreateBrowserTab = commands.create.isBrowserSupported();

  const handleActivate = useCallback(
    (entry: ActivityRailEntryId) => {
      const activation = resolveActivityRailActivation({
        entry,
        tabs: uiTabs.map((tab) => ({ tabId: tab.tabId, kind: tab.target.kind })),
      });
      if (activation.kind === "focus") {
        commands.tabs.reveal(activation.tabId);
        return;
      }
      if (entry === "changes" || entry === "files") {
        commands.explorer.openView(entry, { isCompact: isMobile });
        return;
      }
      if (entry === "browser") {
        commands.create.launch({ kind: "browser" }, { kind: "open" });
        return;
      }
      commands.create.launch({ kind: "terminal" }, { kind: "open" });
    },
    [commands, isMobile, uiTabs],
  );

  return useMemo(() => {
    const entries = resolveActivityRailEntries({
      changes: headerFields.isGitCheckout,
      browser: showCreateBrowserTab,
      terminal: true,
      files: true,
    });
    const kindByTabId = new Map(uiTabs.map((tab) => [tab.tabId, tab.target.kind]));
    const middleKinds = workspaceMiddleTabKinds({
      panes: workspaceLayout ? collectAllPanes(workspaceLayout.root) : [],
      explorerPaneId: explorerSidebarPaneId,
      kindByTabId,
    });
    let explorerKind: string | null = null;
    if (isExplorerSidebarShowing && workspaceLayout && explorerSidebarPaneId) {
      const focusedTabId = findPaneById(workspaceLayout.root, explorerSidebarPaneId)?.focusedTabId;
      explorerKind = focusedTabId
        ? (uiTabs.find((tab) => tab.tabId === focusedTabId)?.target.kind ?? null)
        : null;
    }
    const presentation = resolveActivityRailPresentation({
      enabled: !isMobile && !desktopFocusModeEnabled,
      sidebarOpen: desktopSidebarOpen,
      sidebarEmpty: workspaceSidebarIsEmpty(middleKinds),
      middleHasEditorTab:
        workspaceMiddleHasEditorTab(middleKinds) ||
        (explorerKind !== null && workspaceMiddleHasEditorTab([explorerKind])),
      entryCount: entries.length,
    });
    if (presentation === "hidden") {
      return { rail: null, canvas: null };
    }
    const view = (
      <WorkspaceActivityRail
        variant={presentation}
        contextLabel={resolveActivityRailContextLabel({
          projectName: headerFields.subtitle,
          workspaceName: headerFields.title,
        })}
        entries={entries}
        activeEntry={resolveActiveActivityRailEntry({
          focusedKind: focusedPane.activeTab?.descriptor.kind ?? null,
          explorerKind,
        })}
        onActivate={handleActivate}
      />
    );
    return presentation === "rail" ? { rail: view, canvas: null } : { rail: null, canvas: view };
  }, [
    desktopFocusModeEnabled,
    desktopSidebarOpen,
    explorerSidebarPaneId,
    focusedPane.activeTab?.descriptor.kind,
    handleActivate,
    headerFields.isGitCheckout,
    headerFields.subtitle,
    headerFields.title,
    isExplorerSidebarShowing,
    isMobile,
    showCreateBrowserTab,
    uiTabs,
    workspaceLayout,
  ]);
}
