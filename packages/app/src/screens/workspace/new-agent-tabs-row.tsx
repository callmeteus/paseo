import { useCallback, useMemo, type ReactElement } from "react";
import { useRouter } from "expo-router";
import { collectAllTabs, useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { buildWorkspaceTabPersistenceKey, type WorkspaceTabTarget } from "@/workspace-tabs/model";
import { navigateToWorkspace } from "@/stores/navigation-active-workspace-store";
import { deriveWorkspacePaneState } from "@/screens/workspace/workspace-pane-state";
import { TabStrip, type TabStripItem } from "@/screens/workspace/tabs/tab-strip";
import { toSingleLineTitle } from "@/screens/workspace/tabs/agent-tab-tooltip";
import {
  WorkspaceTabPresentationResolver,
  type WorkspaceTabPresentation,
} from "@/screens/workspace/workspace-tab-presentation";
import { WorkspaceNewTabMenuContent } from "@/screens/workspace/workspace-new-tab-menu";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";
import { generateDraftId } from "@/stores/draft-keys";
import { buildNewAgentRoute } from "@/utils/host-routes";
import type { Href } from "expo-router";
import { ensurePanelsRegistered } from "@/panels/register-panels";
import { NewTabLauncherProvider, type NewTabLauncher } from "@/workspace-tabs/launcher";
import type { NewTabSelection } from "@/workspace-tabs/new-tab";
import { useCenterChromeLayout } from "@/shell-layout/provider";
import { workspaceRef } from "@/workspace/ref";
import { useTranslation } from "react-i18next";

const noop = () => undefined;

/**
 * The new-agent setup route lives outside WorkspaceScreen, which normally owns
 * the workspace tab strip. Render the strip here as well so opening a new chat
 * does not make the open tabs disappear from the top of the app.
 */
export function NewAgentTabsRow({
  serverId,
  workspaceId,
}: {
  serverId: string;
  workspaceId: string;
}): ReactElement | null {
  // This route renders the tab strip outside WorkspaceScreen, so neither the panels nor the
  // launcher that the new-tab menu needs have been set up. The new-tab menu mounts lazily and
  // would otherwise throw an invariant from useWorkspaceTabLaunchCatalog.
  ensurePanelsRegistered();
  const { t } = useTranslation();
  const router = useRouter();
  const centerChrome = useCenterChromeLayout();
  const workspace = workspaceRef(serverId, workspaceId);
  const persistenceKey = buildWorkspaceTabPersistenceKey({ serverId, workspaceId }) ?? "";
  const workspaceLayout = useWorkspaceLayoutStore((state) =>
    persistenceKey ? (state.layoutByWorkspace[persistenceKey] ?? null) : null,
  );
  const uiTabs = useMemo(
    () => (workspaceLayout ? collectAllTabs(workspaceLayout.root) : []),
    [workspaceLayout],
  );
  const paneState = useMemo(
    () =>
      deriveWorkspacePaneState({
        layout: workspaceLayout,
        tabs: uiTabs,
        paneId: workspaceLayout?.focusedPaneId ?? "",
      }),
    [uiTabs, workspaceLayout],
  );
  const tabs = useMemo<TabStripItem[]>(
    () =>
      paneState.tabs.map((tab) => ({
        tab: tab.descriptor,
        isActive: tab.descriptor.tabId === paneState.activeTabId,
        isClosing: false,
      })),
    [paneState.activeTabId, paneState.tabs],
  );
  const panePanelKinds = useMemo(() => tabs.map((item) => item.tab.kind), [tabs]);
  const loadingName = t("common.states.loading");

  const resolvePresentation = useCallback(
    (
      tab: WorkspaceTabDescriptor,
      render: (presentation: WorkspaceTabPresentation, name: string) => ReactElement,
    ) => (
      <WorkspaceTabPresentationResolver tab={tab} workspace={workspace}>
        {(presentation) => {
          const rawName =
            presentation.titleState === "loading" ? loadingName : presentation.tooltip;
          const name = tab.target.kind === "agent" ? toSingleLineTitle(rawName) : rawName;
          return render(presentation, name);
        }}
      </WorkspaceTabPresentationResolver>
    ),
    [loadingName, workspace],
  );

  const onNavigateTab = useCallback(
    (tabId: string) => {
      const tab = paneState.tabs.find((entry) => entry.descriptor.tabId === tabId);
      if (!tab) return;
      navigateToWorkspace({
        serverId,
        workspaceId,
        target: tab.descriptor.target as WorkspaceTabTarget,
      });
    },
    [paneState.tabs, serverId, workspaceId],
  );

  const onCloseTab = useCallback(
    (tabId: string) => {
      if (persistenceKey) {
        useWorkspaceLayoutStore.getState().closeTab(persistenceKey, tabId);
      }
    },
    [persistenceKey],
  );

  const openDraft = useCallback(
    (draftId: string, openui?: boolean) =>
      navigateToWorkspace({
        serverId,
        workspaceId,
        target: { kind: "draft", draftId, ...(openui ? { openui: true } : {}) },
      }),
    [serverId, workspaceId],
  );
  const launcher = useMemo<NewTabLauncher>(
    () => ({
      showChanges: false,
      showPullRequest: false,
      showBrowser: false,
      terminalDisabled: true,
      launch: (selection: NewTabSelection) => {
        if (selection.kind === "agent") {
          router.push(
            buildNewAgentRoute({
              serverId,
              workspaceId,
              draftId: generateDraftId(),
            }) as Href,
          );
          return;
        }
        if (selection.kind === "chat") {
          openDraft(generateDraftId(), true);
          return;
        }
        if (selection.kind === "target") {
          navigateToWorkspace({ serverId, workspaceId, target: selection.target });
        }
      },
    }),
    [openDraft, router, serverId, workspaceId],
  );
  const renderNewTabMenu = useCallback(
    () => (
      <WorkspaceNewTabMenuContent
        workspace={workspace}
        purpose="primary"
        host="main"
        panePanelKinds={panePanelKinds}
        paneId={paneState.pane?.id}
      />
    ),
    [panePanelKinds, paneState.pane?.id, workspace],
  );
  const renderMenu = useCallback(() => null, []);

  if (!persistenceKey) return null;

  return (
    <NewTabLauncherProvider value={launcher}>
      <TabStrip
        paneId={paneState.pane?.id}
        isFocused={true}
        tabs={tabs}
        resolvePresentation={resolvePresentation}
        availableWidth={centerChrome.tabRailWidth}
        onSelect={onNavigateTab}
        onClose={onCloseTab}
        renderMenu={renderMenu}
        renderNewTabMenu={renderNewTabMenu}
        focusModeEnabled={false}
        onExitFocusMode={noop}
      />
    </NewTabLauncherProvider>
  );
}
