import { useCallback, useMemo, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Text } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import Archive from "lucide-react-native/icons/archive";
import Copy from "lucide-react-native/icons/copy";
import FolderInput from "lucide-react-native/icons/folder-input";
import Trash2 from "lucide-react-native/icons/trash";
import X from "lucide-react-native/icons/x";
import { CommandPanel, CommandPanelRow } from "@/components/ui/command-panel";
import { ScrollView } from "@/components/ui/scroll-view";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { useToast } from "@/contexts/toast-context";
import {
  requestSidebarReveal,
  workspaceKeyForSidebarRow,
} from "@/components/sidebar/sidebar-reveal";
import { useSessionStore, type SessionState } from "@/stores/session-store";
import { navigateToWorkspace } from "@/stores/navigation-active-workspace-store";
import { navigateToAgent } from "@/utils/navigate-to-agent";
import { buildWorkspaceDraftAgentConfig } from "@/screens/workspace/workspace-draft-agent-config";
import {
  closeTabDropToWorkspace,
  useTabDropToWorkspaceRequest,
} from "@/screens/workspace/tab-drop-to-workspace-store";
import { workspaceIsEmptyAfterMove } from "@/screens/workspace/workspace-empty-after-move";
import { archiveWorkspaceOptimistically } from "@/workspace/workspace-archive";
import { ICON_SIZE, type Theme } from "@/styles/theme";

const ThemedCopy = withUnistyles(Copy);
const ThemedFolderInput = withUnistyles(FolderInput);
const ThemedArchive = withUnistyles(Archive);
const ThemedTrash = withUnistyles(Trash2);
const ThemedX = withUnistyles(X);
const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);
const mutedMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

type DropAction = "move" | "copy" | "archive" | "delete";

function ActionRow({
  variant,
  title,
  description,
  pending,
  disabled,
  testID,
  onPress,
}: {
  variant: "move" | "copy" | "archive" | "delete" | "keep";
  title: string;
  description: string;
  pending: boolean;
  disabled: boolean;
  testID: string;
  onPress: () => void;
}) {
  let icon;
  if (variant === "move") {
    icon = <ThemedFolderInput size={ICON_SIZE.sm} uniProps={mutedMapping} />;
  } else if (variant === "copy") {
    icon = <ThemedCopy size={ICON_SIZE.sm} uniProps={mutedMapping} />;
  } else if (variant === "archive") {
    icon = <ThemedArchive size={ICON_SIZE.sm} uniProps={mutedMapping} />;
  } else if (variant === "delete") {
    icon = <ThemedTrash size={ICON_SIZE.sm} uniProps={mutedMapping} />;
  } else {
    icon = <ThemedX size={ICON_SIZE.sm} uniProps={mutedMapping} />;
  }
  let trailing;
  if (pending) {
    trailing = <ThemedLoadingSpinner size="small" uniProps={mutedMapping} />;
  }
  return (
    <CommandPanelRow
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      title={title}
      meta={description}
      metaLines={2}
      trailing={trailing}
    >
      {icon}
    </CommandPanelRow>
  );
}

function resolveEmptySourceWorkspace(input: {
  session: SessionState | null;
  sourceWorkspaceId: string | undefined;
  movedAgentId: string;
}): { sourceName: string; isEmpty: boolean } {
  const sourceWorkspace = input.sourceWorkspaceId
    ? (input.session?.workspaces.get(input.sourceWorkspaceId) ?? null)
    : null;
  const sourceName = sourceWorkspace?.title?.trim() || sourceWorkspace?.name || "";
  if (!sourceName) {
    return { sourceName: "", isEmpty: false };
  }
  return {
    sourceName,
    isEmpty: workspaceIsEmptyAfterMove({
      agents: input.session?.agents ?? new Map(),
      agentDetails: input.session?.agentDetails,
      sourceWorkspaceId: input.sourceWorkspaceId,
      movedAgentId: input.movedAgentId,
    }),
  };
}

async function deleteEmptyWorkspace(input: {
  client: {
    deleteWorkspace: (workspaceId: string, options?: { deleteFiles?: boolean }) => Promise<unknown>;
  };
  workspaceId: string;
  workspaceKind: string | undefined;
}): Promise<void> {
  await input.client.deleteWorkspace(input.workspaceId, {
    deleteFiles: input.workspaceKind === "worktree",
  });
}

function applyMovedSource(input: {
  sourceIsEmpty: boolean;
  sourceWorkspaceId: string | undefined;
  sourceName: string;
  onEmpty: (source: { workspaceId: string; name: string }) => void;
  onClose: () => void;
}): void {
  if (input.sourceIsEmpty && input.sourceWorkspaceId) {
    input.onEmpty({ workspaceId: input.sourceWorkspaceId, name: input.sourceName });
    return;
  }
  input.onClose();
}

interface EmptySourceClient {
  archiveWorkspace: (workspaceId: string) => Promise<{ error: string | null }>;
  deleteWorkspace: (workspaceId: string, options?: { deleteFiles?: boolean }) => Promise<unknown>;
}

async function runEmptySourceAction(input: {
  action: "archive" | "delete";
  client: EmptySourceClient;
  serverId: string;
  workspaceId: string;
  workspaceKind: string | undefined;
}): Promise<void> {
  if (input.action === "archive") {
    await archiveWorkspaceOptimistically({
      client: input.client,
      workspace: { serverId: input.serverId, workspaceId: input.workspaceId },
    });
    return;
  }
  await deleteEmptyWorkspace({
    client: input.client,
    workspaceId: input.workspaceId,
    workspaceKind: input.workspaceKind,
  });
}

function EmptySourcePrompt({
  sourceName,
  pendingAction,
  onArchive,
  onDelete,
  onKeep,
  t,
}: {
  sourceName: string;
  pendingAction: DropAction | null;
  onArchive: () => void;
  onDelete: () => void;
  onKeep: () => void;
  t: TFunction;
}) {
  return (
    <>
      <Text style={styles.message}>
        {t("workspace.tabs.dropToWorkspace.emptySourceMessage", { source: sourceName })}
      </Text>
      <ActionRow
        variant="archive"
        title={t("workspace.tabs.dropToWorkspace.archiveSource")}
        description={t("workspace.tabs.dropToWorkspace.archiveSourceHint")}
        pending={pendingAction === "archive"}
        disabled={pendingAction !== null}
        testID="tab-drop-to-workspace-archive-source"
        onPress={onArchive}
      />
      <ActionRow
        variant="delete"
        title={t("workspace.tabs.dropToWorkspace.deleteSource")}
        description={t("workspace.tabs.dropToWorkspace.deleteSourceHint")}
        pending={pendingAction === "delete"}
        disabled={pendingAction !== null}
        testID="tab-drop-to-workspace-delete-source"
        onPress={onDelete}
      />
      <ActionRow
        variant="keep"
        title={t("workspace.tabs.dropToWorkspace.keepSource")}
        description={t("workspace.tabs.dropToWorkspace.keepSourceHint")}
        pending={false}
        disabled={pendingAction !== null}
        testID="tab-drop-to-workspace-keep-source"
        onPress={onKeep}
      />
    </>
  );
}

function SheetContent({
  emptySource,
  agentName,
  workspaceName,
  pendingAction,
  onArchive,
  onDelete,
  onKeep,
  onMove,
  onCopy,
  t,
}: {
  emptySource: { workspaceId: string; name: string } | null;
  agentName: string;
  workspaceName: string;
  pendingAction: DropAction | null;
  onArchive: () => void;
  onDelete: () => void;
  onKeep: () => void;
  onMove: () => void;
  onCopy: () => void;
  t: TFunction;
}) {
  if (emptySource) {
    return (
      <EmptySourcePrompt
        sourceName={emptySource.name}
        pendingAction={pendingAction}
        onArchive={onArchive}
        onDelete={onDelete}
        onKeep={onKeep}
        t={t}
      />
    );
  }
  return (
    <>
      <Text style={styles.message}>
        {t("workspace.tabs.dropToWorkspace.message", { agent: agentName })}
      </Text>
      <ActionRow
        variant="move"
        title={t("workspace.tabs.dropToWorkspace.move", { workspace: workspaceName })}
        description={t("workspace.tabs.dropToWorkspace.moveHint")}
        pending={pendingAction === "move"}
        disabled={pendingAction !== null}
        testID="tab-drop-to-workspace-move"
        onPress={onMove}
      />
      <ActionRow
        variant="copy"
        title={t("workspace.tabs.dropToWorkspace.copy", { workspace: workspaceName })}
        description={t("workspace.tabs.dropToWorkspace.copyHint")}
        pending={pendingAction === "copy"}
        disabled={pendingAction !== null}
        testID="tab-drop-to-workspace-copy"
        onPress={onCopy}
      />
    </>
  );
}

export function TabDropToWorkspaceSheet() {
  const { t } = useTranslation();
  const toast = useToast();
  const request = useTabDropToWorkspaceRequest();
  const [pendingAction, setPendingAction] = useState<DropAction | null>(null);
  const [emptySource, setEmptySource] = useState<{ workspaceId: string; name: string } | null>(
    null,
  );

  const session = useSessionStore((state) => (request ? state.sessions[request.serverId] : null));
  const agent = request ? (session?.agents.get(request.agentId) ?? null) : null;
  const targetWorkspace = request
    ? (session?.workspaces.get(request.targetWorkspaceId) ?? null)
    : null;
  const client = session?.client ?? null;
  const visible = Boolean(request && agent && targetWorkspace && client);
  const workspaceName = targetWorkspace?.title?.trim() || targetWorkspace?.name || "";
  const agentName = agent?.title?.trim() || t("workspace.tabs.fallback.agent");
  const header = useMemo(
    () => ({
      title: emptySource
        ? t("workspace.tabs.dropToWorkspace.emptySourceTitle")
        : t("workspace.tabs.dropToWorkspace.title"),
    }),
    [emptySource, t],
  );

  const buildCloneConfig = useCallback(() => {
    if (!agent) return null;
    // COMPAT(providerOptions): `features` became the agent's `options` record.
    const providerOptions: Record<string, unknown> = { ...agent.options };
    const cwd = targetWorkspace?.workspaceDirectory?.trim() || agent.cwd;
    return {
      ...buildWorkspaceDraftAgentConfig({
        provider: agent.provider,
        cwd,
        ...(agent.currentModeId ? { modeId: agent.currentModeId } : {}),
        ...(agent.workflowModeId ? { workflowModeId: agent.workflowModeId } : {}),
        ...(agent.model ? { model: agent.model } : {}),
        ...(agent.thinkingOptionId ? { thinkingOptionId: agent.thinkingOptionId } : {}),
        providerOptions,
      }),
      ...(agent.title?.trim() ? { title: agent.title.trim() } : {}),
    };
  }, [agent, targetWorkspace]);

  const handleMove = useCallback(async () => {
    if (!client || !agent || !request || pendingAction) return;
    setPendingAction("move");
    const sourceWorkspaceId = agent.workspaceId;
    try {
      await client.setAgentWorkspace(agent.id, request.targetWorkspaceId);
      requestSidebarReveal(
        workspaceKeyForSidebarRow({
          serverId: request.serverId,
          workspaceId: request.targetWorkspaceId,
        }),
      );
      navigateToAgent({ serverId: request.serverId, agentId: agent.id });
      const { sourceName, isEmpty: sourceIsEmpty } = resolveEmptySourceWorkspace({
        session,
        sourceWorkspaceId,
        movedAgentId: agent.id,
      });
      toast.show(t("workspace.tabs.dropToWorkspace.moved", { workspace: workspaceName }), {
        variant: "info",
      });
      applyMovedSource({
        sourceIsEmpty,
        sourceWorkspaceId,
        sourceName,
        onEmpty: setEmptySource,
        onClose: closeTabDropToWorkspace,
      });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("workspace.tabs.dropToWorkspace.moveFailed"),
      );
    } finally {
      setPendingAction(null);
    }
  }, [agent, client, pendingAction, request, session, t, toast, workspaceName]);

  const handleEmptySourceAction = useCallback(
    async (action: "archive" | "delete") => {
      if (!client || !request || !emptySource || pendingAction) return;
      setPendingAction(action);
      try {
        const workspaceKind = session?.workspaces.get(emptySource.workspaceId)?.workspaceKind;
        await runEmptySourceAction({
          action,
          client,
          serverId: request.serverId,
          workspaceId: emptySource.workspaceId,
          workspaceKind,
        });
        closeTabDropToWorkspace();
      } catch (error) {
        let message: string;
        if (error instanceof Error) {
          message = error.message;
        } else if (action === "archive") {
          message = t("workspace.tabs.dropToWorkspace.archiveSourceFailed");
        } else {
          message = t("workspace.tabs.dropToWorkspace.deleteSourceFailed");
        }
        toast.error(message);
      } finally {
        setPendingAction(null);
      }
    },
    [client, emptySource, pendingAction, request, session, t, toast],
  );

  const handleKeepSource = useCallback(() => {
    closeTabDropToWorkspace();
  }, []);

  const handleArchiveSource = useCallback(() => {
    void handleEmptySourceAction("archive");
  }, [handleEmptySourceAction]);

  const handleDeleteSource = useCallback(() => {
    void handleEmptySourceAction("delete");
  }, [handleEmptySourceAction]);

  const handleCopy = useCallback(async () => {
    const config = buildCloneConfig();
    if (!client || !agent || !request || !config || pendingAction) return;
    setPendingAction("copy");
    try {
      const created = await client.createAgent({
        workspaceId: request.targetWorkspaceId,
        config,
      });
      requestSidebarReveal(
        workspaceKeyForSidebarRow({
          serverId: request.serverId,
          workspaceId: request.targetWorkspaceId,
        }),
      );
      navigateToWorkspace({
        serverId: request.serverId,
        workspaceId: request.targetWorkspaceId,
        target: { kind: "agent", agentId: created.id },
      });
      toast.show(t("workspace.tabs.dropToWorkspace.copied", { workspace: workspaceName }), {
        variant: "info",
      });
      closeTabDropToWorkspace();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("workspace.tabs.dropToWorkspace.copyFailed"),
      );
    } finally {
      setPendingAction(null);
    }
  }, [agent, buildCloneConfig, client, pendingAction, request, t, toast, workspaceName]);

  const close = useCallback(() => {
    if (pendingAction) return;
    closeTabDropToWorkspace();
  }, [pendingAction]);

  return (
    <CommandPanel
      title={header.title}
      visible={visible}
      onClose={close}
      testID="tab-drop-to-workspace-sheet"
    >
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <SheetContent
          emptySource={emptySource}
          agentName={agentName}
          workspaceName={workspaceName}
          pendingAction={pendingAction}
          onArchive={handleArchiveSource}
          onDelete={handleDeleteSource}
          onKeep={handleKeepSource}
          onMove={handleMove}
          onCopy={handleCopy}
          t={t}
        />
      </ScrollView>
    </CommandPanel>
  );
}

const styles = StyleSheet.create((theme) => ({
  scroll: {
    flexGrow: 0,
    maxHeight: 420,
  },
  content: {
    paddingBottom: theme.spacing[2],
  },
  message: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[3],
  },
}));
