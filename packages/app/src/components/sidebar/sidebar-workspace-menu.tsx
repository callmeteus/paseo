import {
  useMemo,
  useCallback,
  type ComponentProps,
  type PropsWithChildren,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { View, type GestureResponderEvent, type PressableStateCallbackType } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import Archive from "lucide-react-native/icons/archive";
import CheckSquare from "lucide-react-native/icons/square-check-big";
import Circle from "lucide-react-native/icons/circle";
import CircleCheck from "lucide-react-native/icons/circle-check";
import Copy from "lucide-react-native/icons/copy";
import FolderInput from "lucide-react-native/icons/folder-input";
import MoreVertical from "lucide-react-native/icons/ellipsis-vertical";
import Pencil from "lucide-react-native/icons/pencil";
import Pin from "lucide-react-native/icons/pin";
import PinOff from "lucide-react-native/icons/pin-off";
import Settings2 from "lucide-react-native/icons/settings-2";
import Tag from "lucide-react-native/icons/tag";
import Trash2 from "lucide-react-native/icons/trash-2";
import { getIsElectron, isWeb } from "@/constants/platform";
import { usePointerCapabilities } from "@/hooks/pointer-capabilities";
import {
  isWorkspaceMenuSeparator,
  workspaceMenuRows,
  workspacePinAction,
  type WorkspaceMenuAction,
} from "@/components/sidebar/workspace-menu-model";
import { openMoveWorkspaceToFolder } from "@/screens/workspace/move-workspace-to-folder-store";
import { openEditWorkspace } from "@/projects/edit-workspace-store";
import { getForgePresentation, normalizeForge } from "@/git/forge";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import { useMountedOnceNeeded } from "@/hooks/use-mounted-once-needed";
import { useAppSettings } from "@/hooks/use-settings";
import { densityIconProps } from "@/styles/density";
import type { Theme } from "@/styles/theme";
import type { ShortcutKey } from "@/utils/format-shortcut";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSubTrigger,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { Shortcut } from "@/components/ui/shortcut";
import { useActionHandler, useActionScope } from "@/actions";
import { useViewportWindowHold } from "@/components/viewport-window";
import { OpenInFileManagerMenuItem } from "@/workspace/open-in-file-manager/menu-item";
import { resolveSidebarWorkspaceAccessibilityLabel } from "@/components/sidebar/sidebar-workspace-title";
import { bySizing } from "@/components/ui/control-geometry";
import { trailingRailMargin } from "@/components/sidebar/sidebar-metrics";
import {
  workspaceServiceLabelKey,
  type WorkspaceServiceSummary,
} from "@/components/sidebar/workspace-meta-row";
import {
  useWorkspaceLabelMenuPages,
  WORKSPACE_LABEL_PAGE_ID,
  type WorkspaceLabelTarget,
} from "@/workspace-labels/picker";

const foregroundColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const foregroundMutedColorMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});

const ThemedMoreVertical = withUnistyles(MoreVertical);
/** Larger on touch so the kebab is an easy tap target. */
const KEBAB_BOX = { touch: 32, pointer: 18 };
/** Trimmed top slop prevents overlap with the touch project '+' button immediately above. */
const KEBAB_HIT_SLOP = { top: 4, bottom: 8, left: 8, right: 8 } as const;
const ThemedCopy = withUnistyles(Copy);
const ThemedFolderInput = withUnistyles(FolderInput);
const ThemedArchive = withUnistyles(Archive);
const ThemedTrash2 = withUnistyles(Trash2);
const ThemedCheckSquare = withUnistyles(CheckSquare);
const ThemedCircle = withUnistyles(Circle);
const ThemedPencil = withUnistyles(Pencil);
const ThemedSettings2 = withUnistyles(Settings2);
const ThemedCircleCheck = withUnistyles(CircleCheck);
const ThemedPin = withUnistyles(Pin);
const ThemedPinOff = withUnistyles(PinOff);
const ThemedTag = withUnistyles(Tag);

const copyLeadingIcon = <ThemedCopy size={14} uniProps={foregroundMutedColorMapping} />;
const renameLeadingIcon = <ThemedPencil size={14} uniProps={foregroundMutedColorMapping} />;
const moveToFolderLeadingIcon = (
  <ThemedFolderInput size={14} uniProps={foregroundMutedColorMapping} />
);
const editWorkspaceLeadingIcon = (
  <ThemedSettings2 size={14} uniProps={foregroundMutedColorMapping} />
);
const markAsReadLeadingIcon = (
  <ThemedCircleCheck size={14} uniProps={foregroundMutedColorMapping} />
);
const markAsUnreadLeadingIcon = <ThemedCircle size={14} uniProps={foregroundMutedColorMapping} />;
const selectLeadingIcon = <ThemedCheckSquare size={14} uniProps={foregroundMutedColorMapping} />;
const archiveLeadingIcon = <ThemedArchive size={14} uniProps={foregroundMutedColorMapping} />;
const deleteLeadingIcon = <ThemedTrash2 size={14} uniProps={foregroundMutedColorMapping} />;
const pinLeadingIcon = <ThemedPin size={14} uniProps={foregroundMutedColorMapping} />;
const unpinLeadingIcon = <ThemedPinOff size={14} uniProps={foregroundMutedColorMapping} />;

function stopRowPress(event: GestureResponderEvent): void {
  event.stopPropagation();
}

/** Pin and archive sit beside the workspace menu while that menu is showing. */
export function SidebarWorkspaceHoverActions({
  workspaceKey,
  isPinned,
  onTogglePin,
  children,
}: {
  workspaceKey: string;
  isPinned?: boolean;
  onTogglePin?: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const pinAction = workspacePinAction(isPinned === true);
  const pinLabel = t(`sidebar.workspace.actions.${pinAction}`);
  const handlePin = useCallback(
    (event: GestureResponderEvent) => {
      stopRowPress(event);
      onTogglePin?.();
    },
    [onTogglePin],
  );
  return (
    <View style={styles.hoverActions}>
      {onTogglePin ? (
        <ToolbarButton
          label={pinLabel}
          onPress={handlePin}
          style={styles.hoverIconButton}
          testID={`sidebar-workspace-pin-${workspaceKey}`}
        >
          {pinAction === "unpin" ? (
            <ThemedPinOff size={14} uniProps={foregroundMutedColorMapping} />
          ) : (
            <ThemedPin size={14} uniProps={foregroundMutedColorMapping} />
          )}
        </ToolbarButton>
      ) : null}
      {children}
    </View>
  );
}

/** Pointer-only, so it is always the kebab's pointer size. */
const ARCHIVE_BUTTON_SIZE = 18;
/** Keeps a press aimed at the kebab from landing on the one-click archive. */
const ARCHIVE_BUTTON_KEBAB_GAP = 8;
/** The width the archive button and its gap take up left of the kebab. */
export const ARCHIVE_BUTTON_FOOTPRINT = ARCHIVE_BUTTON_SIZE + ARCHIVE_BUTTON_KEBAB_GAP;

const triggerIconProps = densityIconProps("sm", foregroundMutedColorMapping);
const triggerIconHoveredProps = densityIconProps("sm", foregroundColorMapping);

function renderTriggerIcon({ hovered }: { hovered?: boolean }) {
  return <ThemedMoreVertical uniProps={hovered ? triggerIconHoveredProps : triggerIconProps} />;
}

/** One-click archive beside the kebab, for pointer rows that reveal it on hover. */
export function SidebarWorkspaceArchiveButton({
  workspaceKey,
  onArchive,
}: {
  workspaceKey: string;
  onArchive: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ToolbarButton
      label={t("sidebar.workspace.actions.archiveWorkspace")}
      onPress={onArchive}
      style={styles.hoverIconButton}
      testID={`sidebar-workspace-archive-button-${workspaceKey}`}
    >
      <ThemedArchive size={14} uniProps={foregroundMutedColorMapping} />
    </ToolbarButton>
  );
}

export interface SidebarWorkspaceMenuProps {
  workspaceKey: string;
  serverId?: string;
  workspaceId?: string;
  /** The project this workspace belongs to. The edit row needs it to find the project. */
  projectViewKey?: string;
  workspaceLabels?: readonly string[];
  onCopyPath?: () => void;
  onCopyBranchName?: () => void;
  onRename?: () => void;
  onMarkAsRead?: () => void;
  onMarkAsUnread?: () => void;
  onSelectWorkspace?: () => void;
  onArchive: () => void;
  archiveLabel?: string;
  archiveStatus?: "idle" | "pending" | "success";
  archivePendingLabel?: string;
  archiveShortcutKeys?: ShortcutKey[][] | null;
  deleteShortcutKeys?: ShortcutKey[][] | null;
  onDelete?: () => void;
  isPinned?: boolean;
  onTogglePin?: () => void;
  openInFileManagerPath?: string | null;
  /**
   * Lifted so the row that reveals the kebab can keep it mounted while its menu is up. See
   * `useOpenKebabMenuVisibility`.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

interface SidebarWorkspaceMenuItemsProps extends Omit<
  SidebarWorkspaceMenuProps,
  "onArchive" | "open" | "onOpenChange"
> {
  onArchive?: () => void;
}

type MenuSurface = "context" | "dropdown";

function WorkspaceMenuItem({
  surface,
  children,
  ...props
}: PropsWithChildren<
  Omit<ComponentProps<typeof DropdownMenuItem>, "children"> & {
    surface: MenuSurface;
  }
>) {
  if (surface === "context") {
    return <ContextMenuItem {...props}>{children}</ContextMenuItem>;
  }
  return <DropdownMenuItem {...props}>{children}</DropdownMenuItem>;
}

function MoveWorkspaceToFolderMenuItem({
  surface,
  workspaceKey,
  serverId,
  workspaceId,
}: {
  surface: MenuSurface;
  workspaceKey: string;
  serverId: string;
  workspaceId: string;
}): ReactNode {
  const { t } = useTranslation();
  const handleSelect = useCallback(() => {
    openMoveWorkspaceToFolder({ serverId, workspaceId });
  }, [serverId, workspaceId]);

  return (
    <WorkspaceMenuItem
      surface={surface}
      testID={`sidebar-workspace-menu-move-to-folder-${workspaceKey}`}
      leading={moveToFolderLeadingIcon}
      onSelect={handleSelect}
    >
      {t("sidebar.workspace.actions.moveToFolder")}
    </WorkspaceMenuItem>
  );
}

function WorkspaceMenuSeparator({ surface }: { surface: MenuSurface }): ReactNode {
  return surface === "context" ? <ContextMenuSeparator /> : <DropdownMenuSeparator />;
}

function EditWorkspaceMenuItem({
  surface,
  workspaceKey,
  serverId,
  projectViewKey,
}: {
  surface: MenuSurface;
  workspaceKey: string;
  serverId: string;
  projectViewKey: string;
}): ReactNode {
  const { t } = useTranslation();
  const handleSelect = useCallback(() => {
    openEditWorkspace({ serverId, projectViewKey });
  }, [serverId, projectViewKey]);

  return (
    <WorkspaceMenuItem
      surface={surface}
      testID={`sidebar-workspace-menu-edit-${workspaceKey}`}
      leading={editWorkspaceLeadingIcon}
      onSelect={handleSelect}
    >
      {t("sidebar.workspace.actions.edit")}
    </WorkspaceMenuItem>
  );
}

function SidebarWorkspaceMenuItems({
  surface,
  workspaceKey,
  serverId,
  workspaceId,
  projectViewKey,
  onCopyPath,
  onCopyBranchName,
  onRename,
  onMarkAsRead,
  onMarkAsUnread,
  onSelectWorkspace,
  onArchive,
  archiveLabel,
  archiveStatus,
  archivePendingLabel,
  archiveShortcutKeys,
  deleteShortcutKeys,
  onDelete,
  isPinned,
  onTogglePin,
  openInFileManagerPath,
}: SidebarWorkspaceMenuItemsProps & { surface: MenuSurface }): ReactNode {
  const { t } = useTranslation();
  const archiveTrailing = useMemo(
    () => (archiveShortcutKeys ? <Shortcut chord={archiveShortcutKeys} /> : null),
    [archiveShortcutKeys],
  );
  const deleteTrailing = useMemo(
    () => (deleteShortcutKeys ? <Shortcut chord={deleteShortcutKeys} /> : null),
    [deleteShortcutKeys],
  );
  // The items are mounted only while the menu is open. Claim Delete here so the
  // key acts on the row whose menu is on screen, not on whichever workspace
  // happens to be routed. It opens the same confirmation.
  const deleteActionScope = useActionScope(`workspace-menu-delete-${workspaceKey}`, {
    active: Boolean(onDelete),
    covers: true,
  });
  useActionHandler(
    "paseo.workspace.delete",
    () => {
      onDelete?.();
    },
    { enabled: Boolean(onDelete), scope: deleteActionScope },
  );
  const labelLeading = useMemo(
    () => <ThemedTag size={14} uniProps={foregroundMutedColorMapping} />,
    [],
  );
  const pinAction = workspacePinAction(isPinned === true);
  const rows = workspaceMenuRows({
    archive: Boolean(onArchive),
    pin: Boolean(onTogglePin),
    rename: Boolean(onRename),
    edit: Boolean(serverId && projectViewKey),
    labels: Boolean(serverId && workspaceId),
    "mark-as-read": Boolean(onMarkAsRead),
    "mark-as-unread": Boolean(onMarkAsUnread),
    move: Boolean(serverId && workspaceId),
    "copy-path": Boolean(onCopyPath),
    "copy-branch": Boolean(onCopyBranchName),
    "open-folder": getIsElectron() && Boolean(openInFileManagerPath?.trim()),
    delete: Boolean(onDelete),
  });

  function renderChatAction(action: WorkspaceMenuAction): ReactNode {
    switch (action) {
      case "archive":
        return onArchive ? (
          <WorkspaceMenuItem
            key={action}
            surface={surface}
            testID={`sidebar-workspace-menu-archive-${workspaceKey}`}
            leading={archiveLeadingIcon}
            trailing={archiveTrailing}
            status={archiveStatus}
            pendingLabel={archivePendingLabel}
            onSelect={onArchive}
          >
            {archiveLabel ?? t("sidebar.workspace.actions.archive")}
          </WorkspaceMenuItem>
        ) : null;
      case "pin":
        return onTogglePin ? (
          <WorkspaceMenuItem
            key={action}
            surface={surface}
            testID={`sidebar-workspace-menu-pin-${workspaceKey}`}
            leading={pinAction === "unpin" ? unpinLeadingIcon : pinLeadingIcon}
            onSelect={onTogglePin}
          >
            {t(`sidebar.workspace.actions.${pinAction}`)}
          </WorkspaceMenuItem>
        ) : null;
      case "rename":
        return onRename ? (
          <WorkspaceMenuItem
            key={action}
            surface={surface}
            testID={`sidebar-workspace-menu-rename-${workspaceKey}`}
            leading={renameLeadingIcon}
            onSelect={onRename}
          >
            {t("sidebar.workspace.actions.rename")}
          </WorkspaceMenuItem>
        ) : null;
      case "edit":
        return serverId && projectViewKey ? (
          <EditWorkspaceMenuItem
            key={action}
            surface={surface}
            workspaceKey={workspaceKey}
            serverId={serverId}
            projectViewKey={projectViewKey}
          />
        ) : null;
      case "labels":
        return serverId && workspaceId ? (
          <DropdownMenuSubTrigger
            key={action}
            id={WORKSPACE_LABEL_PAGE_ID}
            leading={labelLeading}
            testID={`sidebar-workspace-menu-labels-${workspaceKey}`}
          >
            {t("workspaceLabels.title")}
          </DropdownMenuSubTrigger>
        ) : null;
      case "mark-as-read":
        return onMarkAsRead ? (
          <WorkspaceMenuItem
            key={action}
            surface={surface}
            testID={`sidebar-workspace-menu-mark-as-read-${workspaceKey}`}
            leading={markAsReadLeadingIcon}
            onSelect={onMarkAsRead}
          >
            Mark as read
          </WorkspaceMenuItem>
        ) : null;
      case "mark-as-unread":
        return onMarkAsUnread ? (
          <WorkspaceMenuItem
            key={action}
            surface={surface}
            testID={`sidebar-workspace-menu-mark-as-unread-${workspaceKey}`}
            leading={markAsUnreadLeadingIcon}
            onSelect={onMarkAsUnread}
          >
            Mark as unread
          </WorkspaceMenuItem>
        ) : null;
      default:
        return null;
    }
  }

  function renderFileAction(action: WorkspaceMenuAction): ReactNode {
    switch (action) {
      case "move":
        return serverId && workspaceId ? (
          <MoveWorkspaceToFolderMenuItem
            key={action}
            surface={surface}
            workspaceKey={workspaceKey}
            serverId={serverId}
            workspaceId={workspaceId}
          />
        ) : null;
      case "copy-path":
        return onCopyPath ? (
          <WorkspaceMenuItem
            key={action}
            surface={surface}
            testID={`sidebar-workspace-menu-copy-path-${workspaceKey}`}
            leading={copyLeadingIcon}
            onSelect={onCopyPath}
          >
            {t("sidebar.workspace.actions.copyPath")}
          </WorkspaceMenuItem>
        ) : null;
      case "copy-branch":
        return onCopyBranchName ? (
          <WorkspaceMenuItem
            key={action}
            surface={surface}
            testID={`sidebar-workspace-menu-copy-branch-name-${workspaceKey}`}
            leading={copyLeadingIcon}
            onSelect={onCopyBranchName}
          >
            {t("sidebar.workspace.actions.copyBranchName")}
          </WorkspaceMenuItem>
        ) : null;
      case "open-folder":
        return (
          <OpenInFileManagerMenuItem
            key={action}
            serverId={serverId}
            surface={surface}
            path={openInFileManagerPath}
            testID={`sidebar-workspace-menu-open-folder-${workspaceKey}`}
          />
        );
      case "delete":
        return onDelete ? (
          <WorkspaceMenuItem
            key={action}
            surface={surface}
            testID={`sidebar-workspace-menu-delete-${workspaceKey}`}
            leading={deleteLeadingIcon}
            trailing={deleteTrailing}
            destructive
            onSelect={onDelete}
          >
            {t("sidebar.workspace.actions.deletePermanently")}
          </WorkspaceMenuItem>
        ) : null;
      default:
        return null;
    }
  }

  function renderAction(action: WorkspaceMenuAction): ReactNode {
    if (
      action === "move" ||
      action === "copy-path" ||
      action === "copy-branch" ||
      action === "open-folder" ||
      action === "delete"
    ) {
      return renderFileAction(action);
    }
    return renderChatAction(action);
  }

  return (
    <>
      {rows.map((row) =>
        isWorkspaceMenuSeparator(row) ? (
          <WorkspaceMenuSeparator key={row} surface={surface} />
        ) : (
          renderAction(row)
        ),
      )}
      {onSelectWorkspace ? (
        <WorkspaceMenuItem
          surface={surface}
          testID={`sidebar-workspace-menu-select-${workspaceKey}`}
          leading={selectLeadingIcon}
          onSelect={onSelectWorkspace}
        >
          {t("sidebar.workspace.actions.select")}
        </WorkspaceMenuItem>
      ) : null}
    </>
  );
}

export function SidebarWorkspaceMenu({
  workspaceKey,
  serverId,
  workspaceId,
  projectViewKey,
  workspaceLabels,
  onCopyPath,
  onCopyBranchName,
  onRename,
  onMarkAsRead,
  onMarkAsUnread,
  onSelectWorkspace,
  onArchive,
  archiveLabel,
  archiveStatus,
  archivePendingLabel,
  archiveShortcutKeys,
  deleteShortcutKeys,
  onDelete,
  isPinned,
  onTogglePin,
  openInFileManagerPath,
  open,
  onOpenChange,
}: SidebarWorkspaceMenuProps) {
  const { t } = useTranslation();
  const workspaceTarget = useMemo<WorkspaceLabelTarget | null>(
    () =>
      serverId && workspaceId ? { serverId, workspaceId, labels: workspaceLabels ?? [] } : null,
    [serverId, workspaceId, workspaceLabels],
  );
  const pages = useWorkspaceLabelMenuPages(workspaceTarget);
  return (
    <DropdownMenu compactMode="sheet" open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        hitSlop={KEBAB_HIT_SLOP}
        style={triggerStyle}
        accessibilityRole={isWeb ? undefined : "button"}
        accessibilityLabel={t("sidebar.workspace.actions.menu")}
        testID={`sidebar-workspace-kebab-${workspaceKey}`}
      >
        {renderTriggerIcon}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        width={260}
        pages={pages}
        sheetTitle={t("sidebar.workspace.actions.menu")}
      >
        <SidebarWorkspaceMenuItems
          surface="dropdown"
          workspaceKey={workspaceKey}
          serverId={serverId}
          workspaceId={workspaceId}
          projectViewKey={projectViewKey}
          workspaceLabels={workspaceLabels}
          onCopyPath={onCopyPath}
          onCopyBranchName={onCopyBranchName}
          onRename={onRename}
          onMarkAsRead={onMarkAsRead}
          onMarkAsUnread={onMarkAsUnread}
          onSelectWorkspace={onSelectWorkspace}
          onArchive={onArchive}
          onDelete={onDelete}
          archiveLabel={archiveLabel}
          archiveStatus={archiveStatus}
          archivePendingLabel={archivePendingLabel}
          archiveShortcutKeys={archiveShortcutKeys}
          deleteShortcutKeys={deleteShortcutKeys}
          isPinned={isPinned}
          onTogglePin={onTogglePin}
          openInFileManagerPath={openInFileManagerPath}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type ContextTriggerProps = Omit<
  ComponentProps<typeof ContextMenuTrigger>,
  "children" | "enabledOnMobile" | "highlightStyle"
>;

export function SidebarWorkspaceContextMenu({
  children,
  contextMenuOpen,
  onContextMenuOpenChange,
  workspace,
  leadingProjectName,
  hostBadgeLabel,
  serviceSummary,
  workspaceKey,
  onCopyPath,
  onCopyBranchName,
  onRename,
  onMarkAsRead,
  onMarkAsUnread,
  onSelectWorkspace,
  onArchive,
  archiveLabel,
  archiveStatus,
  archivePendingLabel,
  archiveShortcutKeys,
  deleteShortcutKeys,
  onDelete,
  isPinned,
  onTogglePin,
  openInFileManagerPath,
  accessibilityLabel,
  highlightStyle,
  ...triggerProps
}: PropsWithChildren<
  SidebarWorkspaceMenuItemsProps &
    ContextTriggerProps & {
      contextMenuOpen: boolean;
      onContextMenuOpenChange: (open: boolean) => void;
      workspace: SidebarWorkspaceEntry;
      leadingProjectName?: string | null;
      hostBadgeLabel?: string | null;
      serviceSummary?: WorkspaceServiceSummary | null;
      highlightStyle: ComponentProps<typeof ContextMenuTrigger>["highlightStyle"];
    }
>) {
  const {
    settings: { workspaceTitleSource },
  } = useAppSettings();
  const { t } = useTranslation();
  const pullRequestLabel = workspace.prHint
    ? t("workspace.git.pr.accessibility.pullRequest", {
        number: workspace.prHint.number,
        context: getForgePresentation(normalizeForge(workspace.prHint.forge)).changeRequestContext,
      })
    : null;
  const rowAccessibilityLabel = resolveSidebarWorkspaceAccessibilityLabel({
    workspace,
    workspaceTitleSource,
    leadingProjectName,
    hostBadgeLabel,
    pullRequestLabel,
    serviceLabel: serviceSummary
      ? t(workspaceServiceLabelKey(serviceSummary), { name: serviceSummary.name })
      : null,
    t,
  });
  const { finePointer } = usePointerCapabilities();
  const menuMounted = useMountedOnceNeeded(contextMenuOpen);
  useViewportWindowHold(contextMenuOpen);
  const checkboxSpaceKeyProps = useMemo(() => {
    if (!isWeb || triggerProps.accessibilityRole !== "checkbox" || !triggerProps.onPress) {
      return {};
    }
    const onPress = triggerProps.onPress;
    return {
      // React Native Web's Pressable activates Space only for role="button", not checkbox.
      onKeyDown: (event: {
        key?: string;
        repeat?: boolean;
        target?: unknown;
        currentTarget?: unknown;
        preventDefault?: () => void;
      }) => {
        if (triggerProps.disabled) return;
        if (event.target !== event.currentTarget) return;
        if (event.key === " " || event.key === "Spacebar") {
          event.preventDefault?.();
          if (!event.repeat) {
            onPress(event as unknown as GestureResponderEvent);
          }
        }
      },
    };
  }, [triggerProps.accessibilityRole, triggerProps.disabled, triggerProps.onPress]);

  return (
    <ContextMenu
      open={contextMenuOpen}
      onOpenChange={onContextMenuOpenChange}
      enabledOnMobile={false}
    >
      <ContextMenuTrigger
        {...triggerProps}
        {...checkboxSpaceKeyProps}
        accessibilityLabel={accessibilityLabel ?? rowAccessibilityLabel}
        highlightStyle={highlightStyle}
      >
        {children}
      </ContextMenuTrigger>
      {finePointer && menuMounted ? (
        <SidebarWorkspaceContextMenuContent
          workspace={workspace}
          workspaceKey={workspaceKey}
          projectViewKey={workspace.projectViewKey ?? undefined}
          onCopyPath={onCopyPath}
          onCopyBranchName={onCopyBranchName}
          onRename={onRename}
          onMarkAsRead={onMarkAsRead}
          onMarkAsUnread={onMarkAsUnread}
          onSelectWorkspace={onSelectWorkspace}
          onArchive={onArchive}
          onDelete={onDelete}
          archiveLabel={archiveLabel}
          archiveStatus={archiveStatus}
          archivePendingLabel={archivePendingLabel}
          archiveShortcutKeys={archiveShortcutKeys}
          deleteShortcutKeys={deleteShortcutKeys}
          isPinned={isPinned}
          onTogglePin={onTogglePin}
          openInFileManagerPath={openInFileManagerPath}
        />
      ) : null}
    </ContextMenu>
  );
}

function SidebarWorkspaceContextMenuContent({
  workspace,
  workspaceKey,
  ...items
}: SidebarWorkspaceMenuItemsProps & { workspace: SidebarWorkspaceEntry }) {
  const workspaceTarget = useMemo<WorkspaceLabelTarget>(
    () => ({
      serverId: workspace.serverId,
      workspaceId: workspace.workspaceId,
      labels: workspace.labels ?? [],
    }),
    [workspace],
  );
  const pages = useWorkspaceLabelMenuPages(workspaceTarget);
  return (
    <ContextMenuContent
      align="start"
      width={260}
      testID={`sidebar-workspace-context-menu-${workspaceKey}`}
      pages={pages}
    >
      <SidebarWorkspaceMenuItems
        {...items}
        surface="context"
        workspaceKey={workspaceKey}
        serverId={workspace.serverId}
        workspaceId={workspace.workspaceId}
      />
    </ContextMenuContent>
  );
}

function triggerStyle({ hovered = false }: PressableStateCallbackType & { hovered?: boolean }) {
  return [styles.trigger, hovered && styles.triggerHovered];
}

const styles = StyleSheet.create((theme) => ({
  trigger: {
    width: bySizing(KEBAB_BOX),
    height: bySizing(KEBAB_BOX),
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 4,
    // The padded hit box grows out from the dots, which sit on the trailing glyph rail.
    marginRight: trailingRailMargin(KEBAB_BOX),
  },
  triggerHovered: {
    backgroundColor: theme.colors.interactionHighlight,
  },
  hoverActions: {
    flexDirection: "row",
    alignItems: "center",
  },
  hoverIconButton: {
    width: 24,
    height: 24,
  },
}));
