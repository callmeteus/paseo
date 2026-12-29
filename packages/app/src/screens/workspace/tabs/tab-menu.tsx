import React, { Fragment, useCallback, useMemo } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import ArrowLeftToLine from "lucide-react-native/icons/arrow-left-to-line";
import ArrowRightToLine from "lucide-react-native/icons/arrow-right-to-line";
import Copy from "lucide-react-native/icons/copy";
import CopyX from "lucide-react-native/icons/copy-x";
import Download from "lucide-react-native/icons/download";
import FolderInput from "lucide-react-native/icons/folder-input";
import FolderPlus from "lucide-react-native/icons/folder-plus";
import Pencil from "lucide-react-native/icons/pencil";
import RotateCw from "lucide-react-native/icons/rotate-cw";
import Split from "lucide-react-native/icons/split";
import Trash2 from "lucide-react-native/icons/trash-2";
import X from "lucide-react-native/icons/x";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from "@/components/ui/context-menu";
import { useToast } from "@/contexts/toast-context";
import { useFilePanelOpenWithMenu } from "@/file-panels";
import { OPENUI_CHAT_LABEL } from "@/new-workspace-launch/openui";
import { deleteAgentTab } from "@/screens/workspace/delete-agent-tab";
import type { TabMenuContext } from "@/screens/workspace/tabs/tab-strip";
import { FileTabMenu } from "@/screens/workspace/use-file-tab-menu";
import {
  buildWorkspaceDesktopTabActions,
  DEFAULT_WORKSPACE_TAB_MENU_LABELS,
  type WorkspaceTabMenuEntry,
} from "@/screens/workspace/workspace-tab-menu";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";
import { useSessionStore } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";
import { parentDirectory } from "@/add-project-flow/options";
import { DownloadFileMenuItem } from "@/workspace/download-file/menu-item";
import { OpenInFileManagerMenuItem } from "@/workspace/open-in-file-manager/menu-item";
import { useWorkspaceRef, useWorkspaceScreenModel } from "@/workspace/context";
import type { WorkspaceRef } from "@/workspace/ref";

const DROPDOWN_WIDTH = 220;

const ThemedX = withUnistyles(X);
const ThemedCopy = withUnistyles(Copy);
const ThemedRotateCw = withUnistyles(RotateCw);
const ThemedArrowLeftToLine = withUnistyles(ArrowLeftToLine);
const ThemedArrowRightToLine = withUnistyles(ArrowRightToLine);
const ThemedCopyX = withUnistyles(CopyX);
const ThemedPencil = withUnistyles(Pencil);
const ThemedFolderInput = withUnistyles(FolderInput);
const ThemedFolderPlus = withUnistyles(FolderPlus);
const ThemedDownload = withUnistyles(Download);
const ThemedSplit = withUnistyles(Split);
const ThemedTrash2 = withUnistyles(Trash2);
const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

interface TabMenuProps extends TabMenuContext {
  tab: WorkspaceTabDescriptor;
  /** Scopes "close to the left / right / others". Without it, the tab's own pane. */
  paneId: string | undefined;
  onReloadAgent: (agentId: string) => Promise<void>;
}

/** The context menu of one workspace tab. */
export function TabMenu({
  tab,
  paneId,
  index,
  tabCount,
  dismissHover,
  onReloadAgent,
}: TabMenuProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const workspace = useWorkspaceRef();
  const { commands, dialogs } = useWorkspaceScreenModel();
  const agentId = tab.target.kind === "agent" ? tab.target.agentId : null;
  const agentChatMode: "chat" | "agent" = useSessionStore((state) => {
    if (!agentId) return "agent";
    return state.sessions[workspace.serverId]?.agents.get(agentId)?.labels?.[OPENUI_CHAT_LABEL] ===
      "1"
      ? "chat"
      : "agent";
  });
  const tabMenuClient = useSessionStore(
    (state) => state.sessions[workspace.serverId]?.client ?? null,
  );
  const handleSetAgentChatMode = useCallback(
    (targetAgentId: string, mode: "chat" | "agent") => {
      void tabMenuClient?.setAgentChatMode(targetAgentId, mode).catch(() => undefined);
    },
    [tabMenuClient],
  );
  const handleRename = useCallback(
    (renamed: WorkspaceTabDescriptor) => {
      dismissHover();
      dialogs.openRenameTab(renamed);
    },
    [dialogs, dismissHover],
  );
  const handleDeleteAgent = useCallback(
    async (targetAgentId: string) => {
      dismissHover();
      await deleteAgentTab({
        serverId: workspace.serverId,
        agentId: targetAgentId,
        tabId: tab.tabId,
        closeTab: commands.tabs.close,
        t,
        toast,
      });
    },
    [commands.tabs.close, dismissHover, t, tab.tabId, toast, workspace.serverId],
  );
  const { contextMenuTestId, menuEntries } = useMemo(
    () =>
      buildWorkspaceDesktopTabActions({
        tab,
        index,
        tabCount,
        onCopyResumeCommand: commands.copy.resumeCommand,
        onCopyAgentId: commands.copy.agentId,
        onCopyTerminalId: commands.copy.terminalId,
        onReloadAgent,
        onDeleteAgent: handleDeleteAgent,
        onRenameTab: handleRename,
        onCloseTab: commands.tabs.close,
        onCloseTabsToLeft: (tabId) => commands.tabs.closeToLeft(tabId, paneId),
        onCloseTabsToRight: (tabId) => commands.tabs.closeToRight(tabId, paneId),
        onCloseOtherTabs: (tabId) => commands.tabs.closeOthers(tabId, paneId),
        agentChatMode,
        onSetAgentChatMode: agentId ? handleSetAgentChatMode : undefined,
        labels: DEFAULT_WORKSPACE_TAB_MENU_LABELS,
      }),
    [
      agentChatMode,
      agentId,
      commands,
      handleDeleteAgent,
      handleRename,
      handleSetAgentChatMode,
      index,
      onReloadAgent,
      paneId,
      tab,
      tabCount,
    ],
  );
  const content = { workspace, tab, testId: contextMenuTestId, entries: menuEntries };

  if (menuEntries.some((entry) => entry.kind === "file-panel-open-with")) {
    return <FileTabMenuContent {...content} />;
  }
  return renderTabMenuContent(content);
}

interface TabMenuContentProps {
  workspace: WorkspaceRef;
  tab: WorkspaceTabDescriptor;
  testId: string;
  entries: readonly WorkspaceTabMenuEntry[];
}

function FileTabMenuContent(props: TabMenuContentProps) {
  const { workspace, tab, testId } = props;
  const openWith = useFilePanelOpenWithMenu({ workspace, tabId: tab.tabId }, testId);
  return renderTabMenuContent({ ...props, openWith });
}

function renderTabMenuContent({
  workspace,
  tab,
  testId,
  entries,
  openWith,
}: TabMenuContentProps & { openWith?: ReturnType<typeof useFilePanelOpenWithMenu> }) {
  return (
    <ContextMenuContent
      align="start"
      minWidth={DROPDOWN_WIDTH}
      pages={openWith?.pages}
      testID={testId}
    >
      {entries.map((entry) => {
        if (entry.kind === "separator") return <ContextMenuSeparator key={entry.key} />;
        if (entry.kind === "file-actions") {
          return (
            <FileTabMenu key={entry.key} workspace={workspace} tab={tab} testIDBase={testId} />
          );
        }
        if (entry.kind === "file-panel-open-with") {
          return <Fragment key={entry.key}>{openWith?.trigger}</Fragment>;
        }
        if (entry.kind === "file-download") {
          return (
            <DownloadFileMenuItem
              key={entry.key}
              surface="context"
              path={entry.path}
              serverId={workspace.serverId}
              workspaceId={workspace.workspaceId}
              label={entry.label}
              testID={entry.testID}
            />
          );
        }
        if (entry.kind === "file-open-directory") {
          return (
            <OpenInFileManagerMenuItem
              key={entry.key}
              surface="context"
              path={parentDirectory(entry.path) ?? "."}
              serverId={workspace.serverId}
              workspaceId={workspace.workspaceId}
              label={entry.label}
              testID={entry.testID}
            />
          );
        }
        return <TabContextMenuItem key={entry.key} entry={entry} />;
      })}
    </ContextMenuContent>
  );
}

function TabContextMenuItem({
  entry,
}: {
  entry: Extract<WorkspaceTabMenuEntry, { kind: "item" }>;
}) {
  const leading = useMemo(() => {
    switch (entry.icon) {
      case "copy":
        return <ThemedCopy size={16} uniProps={mutedColorMapping} />;
      case "rotate-cw":
        return <ThemedRotateCw size={16} uniProps={mutedColorMapping} />;
      case "arrow-left-to-line":
        return <ThemedArrowLeftToLine size={16} uniProps={mutedColorMapping} />;
      case "arrow-right-to-line":
        return <ThemedArrowRightToLine size={16} uniProps={mutedColorMapping} />;
      case "copy-x":
        return <ThemedCopyX size={16} uniProps={mutedColorMapping} />;
      case "pencil":
        return <ThemedPencil size={16} uniProps={mutedColorMapping} />;
      case "folder-input":
        return <ThemedFolderInput size={16} uniProps={mutedColorMapping} />;
      case "folder-plus":
        return <ThemedFolderPlus size={16} uniProps={mutedColorMapping} />;
      case "split":
        return <ThemedSplit size={16} uniProps={mutedColorMapping} />;
      case "download":
        return <ThemedDownload size={16} uniProps={mutedColorMapping} />;
      case "trash-2":
        return <ThemedTrash2 size={16} uniProps={mutedColorMapping} />;
      case "x":
        return <ThemedX size={16} uniProps={mutedColorMapping} />;
      default:
        return undefined;
    }
  }, [entry.icon]);
  const trailing = useMemo(
    () => (entry.hint ? <Text style={styles.menuItemHint}>{entry.hint}</Text> : undefined),
    [entry.hint],
  );
  return (
    <ContextMenuItem
      testID={entry.testID}
      disabled={entry.disabled}
      destructive={entry.destructive}
      onSelect={entry.onSelect}
      tooltip={entry.tooltip}
      leading={leading}
      trailing={trailing}
    >
      {entry.label}
    </ContextMenuItem>
  );
}

const styles = StyleSheet.create((theme) => ({
  menuItemHint: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
}));
