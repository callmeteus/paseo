import {
  useComposerEditingSession,
  useComposerFullscreen,
  type ComposerEditingSession,
} from "./editing-session";
import type { ComposerTextSource } from "./text-source";
import { createStore, type StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import {
  View,
  Pressable,
  Text,
  StyleSheet as RNStyleSheet,
  type PressableStateCallbackType,
} from "react-native";
import type { TFunction } from "i18next";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo,
  useSyncExternalStore,
  useImperativeHandle,
  memo,
  type ReactElement,
  type Ref,
} from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { CHAT_COLUMN_RAIL_DATASET } from "@/chat-rail";
import { useIsCompactFormFactor } from "@/constants/layout";
import {
  controlSizingForLayout,
  TOOLBAR_CONTROL_GAP,
  TOOLBAR_DISC_GLYPH_SIZES,
  TOOLBAR_DISC_SIZE,
  TOOLBAR_RINGS,
  toolbarGlyphsFor,
  toolbarGlyphTone,
  type ToolbarGlyph,
  toolbarSlot,
} from "@/components/ui/control-geometry";
import { usePanelStore, type MobilePanelView } from "@/stores/panel-store";
import { usePointerCapabilities } from "@/hooks/pointer-capabilities";
import { useShallow } from "zustand/shallow";
import {
  ArrowUp,
  Square,
  Pencil,
  Trash2,
  AudioLines,
  CircleDot,
  FileText,
  GitPullRequest,
  Image as ImageIcon,
  ClipboardPaste,
  Paperclip,
  Info,
  Minus,
  Pause,
  Play,
  MessageSquare,
  X,
} from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import { FOOTER_HEIGHT } from "@/constants/layout";
import {
  AgentControls,
  DraftAgentControls,
  type DraftAgentControlsProps,
} from "@/composer/agent-controls";
import { ContextWindowMeter } from "@/components/context-window-meter";
import { useImageAttachmentPicker } from "@/hooks/use-image-attachment-picker";
import {
  selectAgentSentMessages,
  selectAgentTurnPresentation,
  useSessionStore,
} from "@/stores/session-store";
import { useFilePicker } from "@/hooks/use-file-picker";
import { useFileDrop } from "@/components/file-drop/use-file-drop";
import type { DroppedItem } from "@/components/file-drop/types";
import {
  MessageInput,
  type AttachmentMenuItem,
  type ComposerKeyPressEvent,
  type MessageInputRef,
} from "./input/input";
import type { ImageAttachment, MessagePayload, TextReplacement } from "./types";
import { ICON_SIZE, FONT_SIZE, type Theme } from "@/styles/theme";
import type { AgentGoalState } from "@/utils/agent-snapshots";
import { shouldListCommandsForComposer } from "@/hooks/agent-commands-query";
import { QueuedMessageContent } from "./queued-message-content";
import { GoalStatusIcon } from "./goal-status-icon";
import { useAgentCommandsQuery } from "@/agent-commands/use-query";
import type { DraftCommandTarget } from "@/agent-commands";
import { encodeImages } from "@/utils/encode-images";
import { usePendingComposerSendStore } from "@/composer/pending-send";
import { focusWithRetries } from "@/utils/web-focus";
import {
  cancelComposerAgent,
  dispatchComposerAgentMessage,
  editQueuedComposerMessage,
  removeQueuedComposerMessage,
  findForgeItemByOption,
  isAttachmentSelectedForForgeItem,
  openComposerAttachment,
  pickAndPersistImages,
  queueComposerMessage,
  reorderQueuedComposerMessages,
  removeComposerAttachmentAtIndex,
  sendQueuedComposerMessageNow,
  toggleForgeAttachmentFromPicker,
  uploadFileAttachments,
  type AttachmentPersister,
  type QueueWriter,
  type QueuedComposerMessage,
} from "@/composer/actions";
import {
  createDraftQueueWriter,
  restoreDraftQueueToComposer,
  useDraftQueue,
} from "@/composer/draft/message-queue";
import { persistQueueWithReplicas } from "@/composer/queue-replication";
import { useVoiceOptional } from "@/contexts/voice-context";
import { useToast } from "@/contexts/toast-context";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Shortcut } from "@/components/ui/shortcut";
import { useShortcutKeys } from "@/hooks/use-shortcut-keys";
import { AutocompletePopover } from "@/components/ui/autocomplete-popover";
import type { AutocompleteOption } from "@/components/ui/autocomplete";
import { resolveDraftQueryConfig, useAgentAutocomplete } from "@/hooks/use-agent-autocomplete";
import {
  highlightedCommandNames,
  INLINE_DAEMON_COMMAND_NAMES,
  mergeHighlightedCommandNames,
} from "@/utils/agent-command-autocomplete";
import { usePluginClientSlashCommands } from "@/plugins/client-slash-commands";
import {
  executePluginClientSlashCommand,
  resolvePluginClientSlashCommand,
} from "@/plugins/client-slash-commands/model";
import {
  useHostRuntimeAgentDirectoryStatus,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
} from "@/runtime/host-runtime";
import { useHostFeature } from "@/runtime/host-features";
import { useFetchQuery } from "@/data/query";
import {
  deleteAttachments,
  persistAttachmentFromBlob,
  persistAttachmentFromDataUrl,
  persistAttachmentFromFileUri,
} from "@/attachments/service";
import { resolveAgentControlsMode } from "@/composer/agent-controls/mode";
import { resolveComposerInputMode, type ComposerInputMode } from "@/composer/input-mode";
import { useIsInputLive } from "./input/use-input-live";
import { resolveActiveSendBehavior } from "./input/state";
import { useKeyboardActionHandler } from "@/hooks/use-keyboard-action-handler";
import type { KeyboardActionDefinition } from "@/keyboard/keyboard-action-dispatcher";
import type { MessageInputKeyboardActionKind } from "@/keyboard/actions";
import { shouldQueueAgentInput, submitAgentInput } from "@/composer/submit";
import { ComposerRecall } from "@/composer/recall";
import { createMessageSubmissionWriter } from "@/composer/submission/writer";
import { ComposerKeyboardScopeProvider, useComposerKeyboardScope } from "@/composer/keyboard-scope";
import { usePaneHost } from "@/panels/pane-context";
import { OverlayDismissalScope, useDismissOverlays } from "@/components/ui/overlay-dismissal";
import type { PaneHost } from "@/panels/panel-manifest";
import { useAppSettings } from "@/hooks/use-settings";
import { mergeProviderPreferences, useFormPreferences } from "@/hooks/use-form-preferences";
import { applyProviderSwitch } from "@/composer/agent-controls/apply-provider-switch";
import {
  opencodeModelSwitchCrossesProvider,
  stageProviderSwitch,
  takeProviderSwitch,
  type PendingProviderSwitch,
  type StagedModelTarget,
} from "@/composer/agent-controls/pending-provider-switch";
import { routerPickAsModel } from "@/model-routers/entry-target";
import {
  finishPortingActivity,
  startPortingActivity,
} from "@/composer/agent-controls/porting-activity";
import { navigateToAgent } from "@/utils/navigate-to-agent";
import type { AgentProvider } from "@getpaseo/protocol/agent-types";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { RenderProfile } from "@/utils/render-profiler";
import { AfterPaintPublication } from "@/composer/after-paint-publication";
import { DraggableList } from "@/components/draggable-list";
import type {
  DraggableListDragHandleProps,
  DraggableRenderItemInfo,
} from "@/components/draggable-list.types";
import { isWeb, isNative } from "@/constants/platform";
import type { AgentSkillsStatus, ForgeSearchItem } from "@getpaseo/protocol/messages";
import type {
  AttachmentMetadata,
  ComposerAttachment,
  UserComposerAttachment,
  WorkspaceFileComposerAttachment,
  WorkspaceComposerAttachment,
} from "@/attachments/types";
import type { SelectedFile } from "@/attachments/selected-file";
import { resolveComposerAttachmentSubmitFormat } from "@/composer/attachments/submit";
import { ComposerInputProvider, type ComposerInput } from "@/composer/session";
import type { ComposerFocusOptions } from "@/composer/model";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { insertAtSelection } from "@/composer/insert-text";
import { composerWorkspaceAttachment } from "@/composer/attachments/workspace";
import {
  useWorkspaceAttachmentsForScopes,
  useWorkspaceAttachmentsStore,
} from "@/attachments/workspace-attachments-store";
import { createChatMentionAttachment } from "@/composer/chat-history-attachment";
import {
  inlineChipIdKey,
  preserveDisplaySelection,
  textContainsInlineChipId,
  updateInlineChipBody,
} from "@getpaseo/protocol/inline-chip";
import { droppedItemsToSelectedFiles } from "@/composer/attachments/drop";
import { getFileTypeLabel } from "@/attachments/file-types";
import { Combobox, ComboboxItem, type ComboboxOption } from "@/components/ui/combobox";
import {
  AttachmentFrame,
  AttachmentLabel,
  AttachmentPill,
  AttachmentThumbnail,
} from "@/components/attachment-pill";
import { AttachmentLightbox, type ImageLightboxSource } from "@/components/attachment-lightbox";
import { openExternalUrl } from "@/utils/open-external-url";
import { useIsDictationReady } from "@/hooks/use-is-dictation-ready";
import { useForgeSearchQuery } from "@/git/use-forge-search-query";
import { useCheckoutStatusQuery } from "@/git/use-status-query";
import { useCheckoutPrStatusQuery } from "@/git/use-pr-status-query";
import { getForgePresentation } from "@/git/forge";
import { ForgeBrandIcon } from "@/git/forge-icon";
import { useComposerForgeAutoAttach } from "./forge-auto-attach";
import { readClipboardImage } from "./clipboard-image";
import { normalizeNativePastedImages, type NativePastedFile } from "./native-pasted-image";
import { PluginResourceAttachmentPill, usePluginAttachmentPicker } from "@/plugins";
import { resolveClientSlashCommand, type ClientSlashCommand } from "@/client-slash-commands";
import {
  appendWorkspaceFileAttachment,
  getWorkspaceFileAttachmentKey,
  getWorkspaceFileAttachmentSubtitle,
} from "@/attachments/workspace-file";
import {
  resolveWorkspaceFileDrop,
  type WorkspaceFileDragPayload,
} from "@/attachments/workspace-file-drag";

const composerImageAttachmentPersister: Pick<
  AttachmentPersister,
  "persistFromBlob" | "persistFromDataUrl" | "persistFromFileUri"
> = {
  persistFromBlob: persistAttachmentFromBlob,
  persistFromDataUrl: persistAttachmentFromDataUrl,
  persistFromFileUri: persistAttachmentFromFileUri,
};

type QueuedMessage = QueuedComposerMessage;

type AttachmentListUpdater =
  | UserComposerAttachment[]
  | ((prev: UserComposerAttachment[]) => UserComposerAttachment[]);

const EMPTY_ATTACHMENT_SCOPE_KEYS: readonly string[] = [];

function noop() {}
const noopCallback = () => {};

function resolveIsComposerLocked(
  submitBehavior: "clear" | "preserve-and-lock",
  isSubmitLoading: boolean,
): boolean {
  return submitBehavior === "preserve-and-lock" && isSubmitLoading;
}

function resolveIsVoiceModeForAgent(
  voice: ReturnType<typeof useVoiceOptional>,
  serverId: string,
  agentId: string,
): boolean {
  return voice?.isVoiceModeForAgent(serverId, agentId) ?? false;
}

function resolveKeyboardPriority(isMessageInputFocused: boolean): number {
  return isMessageInputFocused ? 200 : 100;
}

function resolveIsDesktopWebBreakpoint(isMobile: boolean): boolean {
  return isWeb && !isMobile;
}

function resolveCompactLayout(override: boolean | undefined, formFactor: boolean): boolean {
  return override ?? formFactor;
}

function resolveMessagePlaceholder(
  inputMode: ComposerInputMode,
  isDesktopWebBreakpoint: boolean,
  t: TFunction,
  override: string | undefined,
): string {
  // A terminal placeholder names what it launches ("Prompt Codex", "Run a
  // command"), which depends on the selected profile. Only the caller knows
  // that, so it wins when supplied.
  if (override !== undefined) {
    return override;
  }
  if (inputMode === "terminal") {
    return t("composer.placeholders.terminal");
  }
  return isDesktopWebBreakpoint
    ? t("composer.placeholders.desktop")
    : t("composer.placeholders.mobile");
}

function resolveGithubSearchEnabled(
  isGithubPickerOpen: boolean,
  isConnected: boolean,
  cwd: string,
): boolean {
  return isGithubPickerOpen && isConnected && cwd.trim().length > 0;
}

interface AgentModelSource {
  runtimeInfo?: { model?: string | null } | null;
  model?: string | null;
}

function resolveCurrentModelId(agent: AgentModelSource | undefined): string | null {
  return agent?.runtimeInfo?.model ?? agent?.model ?? null;
}

interface AppliedStagedTarget {
  client: DaemonClient;
  serverId: string;
  agentId: string;
  switched: boolean;
  finish?: () => Promise<void>;
}

/**
 * Commits the target the user picked before this message. Same-provider picks
 * apply in place; provider changes port the conversation; a router pick runs
 * the router's entry model, the first target or the next distribution slot.
 */
async function applyStagedTarget(input: {
  client: DaemonClient;
  serverId: string;
  agentId: string;
  workspaceId: string | null;
  pending: PendingProviderSwitch;
  currentProvider: string;
  currentModelId?: string | null;
  persistPreference: (provider: string, modelId: string) => Promise<unknown>;
}): Promise<AppliedStagedTarget> {
  const { client, serverId, agentId, pending } = input;
  const onPersistError = (error: unknown) => {
    console.warn("[Composer] persist ported provider preference failed", error);
  };

  const staged = await stagedModelTarget(client, pending);
  const crossesOpencodeProvider =
    input.currentProvider === "opencode" &&
    staged.provider === "opencode" &&
    opencodeModelSwitchCrossesProvider(input.currentModelId, staged.modelId);
  if (
    staged.targetServerId === serverId &&
    staged.provider === input.currentProvider &&
    !crossesOpencodeProvider
  ) {
    if (staged.modelId) {
      await client.setAgentModel(agentId, staged.modelId);
    }
    if (staged.routerId !== undefined) {
      await client.setAgentModelRouter(agentId, staged.routerId);
    } else if (staged.clearRouter) {
      await client.setAgentModelRouter(agentId, null);
    }
    await input.persistPreference(staged.provider, staged.modelId);
    return { client, serverId, agentId, switched: false };
  }

  const applied = await applyProviderSwitch({
    sourceClient: client,
    sourceServerId: serverId,
    agentId,
    workspaceId: input.workspaceId,
    pending: staged,
    persistPreference: input.persistPreference,
    onPreferencePersistError: onPersistError,
  });
  return {
    client: applied.client,
    serverId: applied.serverId,
    agentId: applied.agentId,
    switched: true,
    finish: applied.finalize,
  };
}

/**
 * Turns a staged router into the model it should run. A model stage is already
 * that choice, so it passes through.
 *
 * @param client - The daemon that owns the router catalog
 * @param pending - The pick waiting for the next message
 * @returns The model target to commit
 */
async function stagedModelTarget(
  client: DaemonClient,
  pending: PendingProviderSwitch,
): Promise<StagedModelTarget> {
  if (pending.kind === "model") return pending;
  const { config } = await client.getDaemonConfig();
  const router = config.modelRouters?.routers.find((entry) => entry.id === pending.routerId);
  const staged = router
    ? routerPickAsModel({
        targetServerId: pending.targetServerId,
        routerId: pending.routerId,
        router,
      })
    : null;
  if (!staged) {
    throw new Error(router ? "This router has no target" : `Router ${pending.routerId} not found`);
  }
  return staged;
}

function resolveCheckoutRemoteUrl(
  checkoutStatus: ReturnType<typeof useCheckoutStatusQuery>["status"],
): string | null {
  return checkoutStatus?.remoteUrl ?? null;
}

function buildCancelButtonStyle(
  pressed: boolean,
  isConnected: boolean,
  isCancellingAgent: boolean,
): object[] {
  const pressedStyle = pressed ? styles.discPressed : undefined;
  const disabled = !isConnected || isCancellingAgent ? styles.buttonDisabled : undefined;
  return [styles.cancelButton, pressedStyle, disabled].filter((value): value is object =>
    Boolean(value),
  );
}

function buildRealtimeVoiceButtonStyle(pressed: boolean, voiceButtonDisabled: boolean): object[] {
  const pressedStyle = pressed ? styles.discPressed : undefined;
  const disabledStyle = voiceButtonDisabled ? styles.buttonDisabled : undefined;
  return [styles.realtimeVoiceButton, pressedStyle, disabledStyle].filter(
    (value): value is object => Boolean(value),
  );
}

function buildAgentStateSelector(serverId: string, agentId: string) {
  return (state: ReturnType<typeof useSessionStore.getState>) => {
    const agent = state.sessions[serverId]?.agents?.get(agentId) ?? null;
    return {
      status: agent?.status ?? null,
      contextWindowMaxTokens: agent?.lastUsage?.contextWindowMaxTokens ?? null,
      contextWindowUsedTokens: agent?.lastUsage?.contextWindowUsedTokens ?? null,
      totalCostUsd: agent?.lastUsage?.totalCostUsd ?? null,
      model: agent?.model ?? null,
      goal: agent?.goal ?? null,
    };
  };
}

interface RenderLeftContentArgs {
  agentControls: DraftAgentControlsProps | undefined;
  agentId: string;
  serverId: string;
  focusInput: () => void;
  isCompactLayout: boolean;
  showAgentControls: boolean;
  showToolbar: boolean;
}

function renderLeftContent(args: RenderLeftContentArgs): ReactElement | null {
  const { agentControls, agentId, serverId, focusInput, isCompactLayout, showToolbar } = args;
  if (!args.showAgentControls) return null;
  if (resolveAgentControlsMode(agentControls) === "draft" && agentControls) {
    return (
      <DraftAgentControls
        {...agentControls}
        draftId={agentId}
        serverId={serverId}
        isCompactLayout={isCompactLayout}
        showToolbar={showToolbar}
      />
    );
  }
  return (
    <AgentControls
      agentId={agentId}
      serverId={serverId}
      onDropdownClose={focusInput}
      isCompactLayout={isCompactLayout}
      showToolbar={showToolbar}
    />
  );
}

interface PendingFileAttachment {
  id: number;
  file: SelectedFile;
}

interface RenderAttachmentTrayArgs {
  serverId: string;
  composerText: string;
  selectedAttachments: ComposerAttachment[];
  pendingFiles: PendingFileAttachment[];
  isComposerLocked: boolean;
  handleOpenAttachment: (attachment: ComposerAttachment) => void;
  handleRemoveAttachment: (index: number) => void;
  labels: {
    openImage: string;
    removeImage: string;
    removeFile: string;
    removeQuote: string;
    openGithub: (kind: string, numberLabel: string) => string;
    removeGithub: (kind: string, numberLabel: string) => string;
  };
}

function renderAttachmentTray(args: RenderAttachmentTrayArgs): ReactElement | null {
  const {
    serverId,
    composerText,
    selectedAttachments,
    pendingFiles,
    isComposerLocked,
    handleOpenAttachment,
    handleRemoveAttachment,
    labels,
  } = args;
  const visibleAttachments = selectedAttachments.filter(
    (attachment) =>
      attachment.kind !== "chat_history" || !textContainsInlineChipId(composerText, attachment.id),
  );
  if (visibleAttachments.length === 0 && pendingFiles.length === 0) return null;
  return (
    <View style={styles.attachmentTray} testID="composer-attachment-tray">
      {selectedAttachments.map((attachment, index) =>
        attachment.kind === "chat_history" && textContainsInlineChipId(composerText, attachment.id)
          ? null
          : renderComposerAttachmentPill({
              serverId,
              attachment,
              index,
              disabled: isComposerLocked,
              onOpen: handleOpenAttachment,
              onRemove: handleRemoveAttachment,
              labels,
            }),
      )}
      {pendingFiles.map(({ id, file }) => (
        <AttachmentFrame key={id} testID="composer-pending-file-attachment">
          <AttachmentLabel
            icon={pendingFilePillIcon}
            title={file.fileName}
            subtitle={getFileTypeLabel(file.fileName) ?? ""}
          />
        </AttachmentFrame>
      ))}
    </View>
  );
}

interface RenderQueueTrackArgs {
  queuedMessages: readonly QueuedMessage[];
  skillNames: readonly string[];
  handleEditQueuedMessage: (id: string) => void;
  handleDeleteQueuedMessage: (id: string) => void;
  handleSendQueuedNow: (id: string) => Promise<void>;
  handleOpenAttachment: (attachment: ComposerAttachment) => void;
  handleReorderQueuedMessages: (items: QueuedMessage[]) => void;
  editLabel: string;
  deleteLabel: string;
  sendNowLabel: string;
  reorderLabel: string;
}

function queuedMessageKey(item: QueuedMessage): string {
  return item.id;
}

// COMPAT(cursor): React Native only types `auto` and `pointer`; `grab` was dropped.
const webGrabCursor = isWeb ? RNStyleSheet.create({ handle: { cursor: "pointer" } }).handle : null;

const QueueTrack = memo(function QueueTrack({
  queuedMessages,
  skillNames,
  handleEditQueuedMessage,
  handleDeleteQueuedMessage,
  handleSendQueuedNow,
  handleOpenAttachment,
  handleReorderQueuedMessages,
  editLabel,
  deleteLabel,
  sendNowLabel,
  reorderLabel,
}: RenderQueueTrackArgs) {
  const data = useMemo(() => [...queuedMessages], [queuedMessages]);
  const renderItem = useCallback(
    ({ item, drag, dragHandleProps }: DraggableRenderItemInfo<QueuedMessage>) => (
      <QueuedMessageRow
        item={item}
        skillNames={skillNames}
        onEdit={handleEditQueuedMessage}
        onDelete={handleDeleteQueuedMessage}
        onSendNow={handleSendQueuedNow}
        onOpenAttachment={handleOpenAttachment}
        editLabel={editLabel}
        deleteLabel={deleteLabel}
        sendNowLabel={sendNowLabel}
        reorderLabel={reorderLabel}
        drag={drag}
        dragHandleProps={dragHandleProps}
      />
    ),
    [
      deleteLabel,
      editLabel,
      handleDeleteQueuedMessage,
      handleEditQueuedMessage,
      handleOpenAttachment,
      handleSendQueuedNow,
      reorderLabel,
      sendNowLabel,
      skillNames,
    ],
  );
  if (data.length === 0) return null;
  return (
    <DraggableList
      data={data}
      keyExtractor={queuedMessageKey}
      renderItem={renderItem}
      onDragEnd={handleReorderQueuedMessages}
      scrollEnabled={false}
      useDragHandle
      containerStyle={styles.queueTrack}
      testID="composer-queue"
    />
  );
});

interface RenderComposerAttachmentPillArgs {
  serverId: string;
  attachment: ComposerAttachment;
  index: number;
  disabled: boolean;
  onOpen: (attachment: ComposerAttachment) => void;
  onRemove: (index: number) => void;
  labels: RenderAttachmentTrayArgs["labels"];
}

function renderComposerAttachmentPill(args: RenderComposerAttachmentPillArgs): ReactElement {
  const { attachment, index, disabled, onOpen, onRemove, labels } = args;
  if (attachment.kind === "image") {
    return (
      <ImageAttachmentPill
        key={attachment.metadata.id}
        attachment={attachment}
        index={index}
        disabled={disabled}
        onOpen={onOpen}
        onRemove={onRemove}
        openLabel={labels.openImage}
        removeLabel={labels.removeImage}
      />
    );
  }
  if (attachment.kind === "file") {
    return (
      <FileAttachmentPill
        key={attachment.attachment.id}
        attachment={attachment}
        index={index}
        disabled={disabled}
        onRemove={onRemove}
        removeLabel={labels.removeFile}
      />
    );
  }
  if (attachment.kind === "quote") {
    return (
      <QuoteAttachmentPill
        key={`quote:${index}`}
        attachment={attachment}
        index={index}
        disabled={disabled}
        onRemove={onRemove}
        removeLabel={labels.removeQuote}
      />
    );
  }
  if (attachment.kind === "workspace_file") {
    return (
      <WorkspaceFileAttachmentPill
        key={`workspace-file:${getWorkspaceFileAttachmentKey(attachment)}`}
        attachment={attachment}
        index={index}
        disabled={disabled}
        onRemove={onRemove}
        removeLabel={labels.removeFile}
      />
    );
  }
  if (composerWorkspaceAttachment.is(attachment)) {
    return composerWorkspaceAttachment.renderPill({
      attachment,
      index,
      disabled,
      onOpen,
      onRemove,
    });
  }
  if (attachment.kind === "plugin_resource") {
    return (
      <PluginResourceAttachmentPill
        serverId={args.serverId}
        key={`${attachment.pluginId}:${attachment.sourceId}:${attachment.item.id}`}
        attachment={attachment}
        index={index}
        disabled={disabled}
        onOpen={onOpen}
        onRemove={onRemove}
        openLabel={labels.openGithub}
        removeLabel={labels.removeGithub}
      />
    );
  }
  return (
    <GithubAttachmentPill
      key={`${attachment.item.kind}:${attachment.item.number}`}
      attachment={attachment}
      index={index}
      disabled={disabled}
      onOpen={onOpen}
      onRemove={onRemove}
      openLabel={labels.openGithub}
      removeLabel={labels.removeGithub}
    />
  );
}

function resolveErrorMessage(error: unknown): string | null {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return null;
}

interface AttemptStartRealtimeVoiceArgs {
  voice: ReturnType<typeof useVoiceOptional>;
  isConnected: boolean;
  hasAgent: boolean;
  serverId: string;
  agentId: string;
  toastErrorRef: { current: (message: string) => void };
}

function attemptStartRealtimeVoice(args: AttemptStartRealtimeVoiceArgs): void {
  const { voice, isConnected, hasAgent, serverId, agentId, toastErrorRef } = args;
  if (!voice || !isConnected || !hasAgent) return;
  if (voice.isVoiceSwitching) return;
  if (voice.isVoiceModeForAgent(serverId, agentId)) return;
  void voice.startVoice(serverId, agentId).catch((error) => {
    console.error("[Composer] Failed to start voice mode", error);
    const message = resolveErrorMessage(error);
    if (message && message.trim().length > 0) {
      toastErrorRef.current(message);
    }
  });
}

function focusMessageInputWithPlatformStrategy(messageInputRef: {
  current: MessageInputRef | null;
}): void {
  if (isNative) {
    messageInputRef.current?.focus();
    return;
  }
  focusWithRetries({
    focus: () => messageInputRef.current?.focus(),
    isFocused: () => {
      const el = messageInputRef.current?.getNativeElement?.() ?? null;
      const active = typeof document !== "undefined" ? document.activeElement : null;
      return Boolean(el) && active === el;
    },
  });
}

interface DispatchComposerKeyboardActionArgs {
  action: KeyboardActionDefinition;
  isPaneFocused: boolean;
  messageInputRef: { current: MessageInputRef | null };
  isAgentRunning: boolean;
  isCancellingAgent: boolean;
  isConnected: boolean;
  handleCancelAgent: () => void;
  focusMessageInputForKeyboardAction: () => void;
}

function dispatchComposerKeyboardAction(args: DispatchComposerKeyboardActionArgs): boolean {
  const {
    action,
    isPaneFocused,
    messageInputRef,
    isAgentRunning,
    isCancellingAgent,
    isConnected,
    handleCancelAgent,
    focusMessageInputForKeyboardAction,
  } = args;
  if (!isPaneFocused) return false;

  if (action.id === "agent.interrupt") {
    if (messageInputRef.current?.runKeyboardAction("dictation-cancel")) return true;
    if (!isAgentRunning || isCancellingAgent || !isConnected) return false;
    handleCancelAgent();
    return true;
  }

  if (action.id === "message-input.focus") {
    focusMessageInputForKeyboardAction();
    return true;
  }

  const passthroughAction = resolveMessageInputPassthroughAction(action.id);
  if (!passthroughAction) return false;
  const result = messageInputRef.current?.runKeyboardAction(passthroughAction);
  if (passthroughAction === "send" || passthroughAction === "dictation-confirm") {
    return result ?? false;
  }
  return true;
}

function ComposerKeyboardRegistration({
  messageInputRef,
  isAgentRunning,
  isCancellingAgent,
  isConnected,
  handleCancelAgent,
  focusMessageInputForKeyboardAction,
  isMessageInputFocused,
  handlerId,
}: Omit<DispatchComposerKeyboardActionArgs, "action" | "isPaneFocused"> & {
  isMessageInputFocused: boolean;
  handlerId: string;
}) {
  const { isActiveComposer } = useComposerKeyboardScope();
  const handleKeyboardAction = useCallback(
    (action: KeyboardActionDefinition): boolean =>
      dispatchComposerKeyboardAction({
        action,
        isPaneFocused: isActiveComposer,
        messageInputRef,
        isAgentRunning,
        isCancellingAgent,
        isConnected,
        handleCancelAgent,
        focusMessageInputForKeyboardAction,
      }),
    [
      focusMessageInputForKeyboardAction,
      handleCancelAgent,
      isActiveComposer,
      isAgentRunning,
      isCancellingAgent,
      isConnected,
      messageInputRef,
    ],
  );

  useKeyboardActionHandler({
    handlerId,
    actions: [
      "agent.interrupt",
      "message-input.focus",
      "message-input.send",
      "message-input.dictation-toggle",
      "message-input.dictation-cancel",
      "message-input.dictation-confirm",
      "message-input.voice-toggle",
      "message-input.voice-mute-toggle",
    ],
    enabled: isActiveComposer,
    priority: resolveKeyboardPriority(isMessageInputFocused),
    isActive: () => isActiveComposer,
    handle: handleKeyboardAction,
  });
  return null;
}

function ComposerAutocomplete(props: React.ComponentProps<typeof AutocompletePopover>) {
  const { isActiveComposer } = useComposerKeyboardScope();
  return <AutocompletePopover {...props} visible={isActiveComposer && props.visible} />;
}

function resolveMessageInputPassthroughAction(
  actionId: string,
): MessageInputKeyboardActionKind | null {
  switch (actionId) {
    case "message-input.send":
      return "send";
    case "message-input.dictation-confirm":
      return "dictation-confirm";
    case "message-input.dictation-toggle":
      return "dictation-toggle";
    case "message-input.dictation-cancel":
      return "dictation-cancel";
    case "message-input.voice-toggle":
      return "voice-toggle";
    case "message-input.voice-mute-toggle":
      return "voice-mute-toggle";
    default:
      return null;
  }
}

interface QueuedMessageRowProps {
  item: QueuedMessage;
  skillNames: readonly string[];
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onSendNow: (id: string) => void;
  onOpenAttachment: (attachment: ComposerAttachment) => void;
  editLabel: string;
  deleteLabel: string;
  sendNowLabel: string;
  reorderLabel: string;
  drag: () => void;
  dragHandleProps: DraggableListDragHandleProps | undefined;
}

function QueuedMessageRow({
  item,
  skillNames,
  onEdit,
  onDelete,
  onSendNow,
  onOpenAttachment,
  editLabel,
  deleteLabel,
  sendNowLabel,
  reorderLabel,
  drag,
  dragHandleProps,
}: QueuedMessageRowProps) {
  const handleEdit = useCallback(() => {
    onEdit(item.id);
  }, [onEdit, item.id]);
  const handleDelete = useCallback(() => {
    onDelete(item.id);
  }, [onDelete, item.id]);
  const handleSendNow = useCallback(() => {
    onSendNow(item.id);
  }, [onSendNow, item.id]);
  const handleLongPress = useCallback(() => {
    drag();
  }, [drag]);
  const message = (
    <QueuedMessageContent
      text={item.text}
      attachments={item.attachments}
      onOpenAttachment={onOpenAttachment}
      skillNames={skillNames}
      numberOfLines={2}
      style={styles.queueText}
    />
  );
  return (
    <View style={styles.queueItem}>
      {isNative ? (
        <Pressable
          style={styles.queueDragHandle}
          onLongPress={handleLongPress}
          delayLongPress={180}
          accessibilityLabel={reorderLabel}
        >
          {message}
        </Pressable>
      ) : (
        <View
          style={[styles.queueDragHandle, webGrabCursor]}
          accessibilityLabel={reorderLabel}
          {...(dragHandleProps?.attributes as object | undefined)}
          {...(dragHandleProps?.listeners as object | undefined)}
          ref={dragHandleProps?.setActivatorNodeRef as unknown as Ref<View>}
        >
          {message}
        </View>
      )}
      <View style={styles.queueActions}>
        <Pressable
          onPress={handleEdit}
          style={styles.queueActionButton}
          accessibilityLabel={editLabel}
          accessibilityRole="button"
        >
          <ThemedPencil size={ICON_SIZE.sm} uniProps={iconForegroundMapping} />
        </Pressable>
        <Pressable
          onPress={handleDelete}
          style={styles.queueActionButton}
          accessibilityLabel={deleteLabel}
          accessibilityRole="button"
        >
          <ThemedTrash size={ICON_SIZE.sm} uniProps={iconForegroundMapping} />
        </Pressable>
        <Pressable
          onPress={handleSendNow}
          style={[styles.queueActionButton, styles.queueSendButton]}
          accessibilityLabel={sendNowLabel}
          accessibilityRole="button"
        >
          <ThemedArrowUp size={ICON_SIZE.sm} uniProps={iconAccentForegroundMapping} />
        </Pressable>
      </View>
    </View>
  );
}

interface GoalBannerRowProps {
  goal: AgentGoalState;
  onEdit: (objective: string) => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}

function formatGoalElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m ${totalSeconds % 60}s`;
  const hours = Math.floor(totalMinutes / 60);
  return `${hours}h ${totalMinutes % 60}m`;
}

/**
 * Goal strip above the composer (Cursor-style): a card with the objective,
 * status badge, elapsed time, and per-goal actions (edit is delegated to the
 * composer input, clear re-sends `/goal clear`). Collapsible to a small pill.
 */
function GoalBannerRow({ goal, onEdit, onPause, onResume, onStop }: GoalBannerRowProps) {
  const { t } = useTranslation();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isDetailsExpanded, setIsDetailsExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [objectiveFullHeight, setObjectiveFullHeight] = useState(0);
  const isPaused = goal.status === "paused";

  useEffect(() => {
    if (isPaused) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [isPaused]);

  const handleExpand = useCallback(() => {
    setIsCollapsed(false);
    setNow(Date.now());
  }, []);
  const handleToggleObjectiveExpanded = useCallback(() => {
    setIsDetailsExpanded((prev) => !prev);
  }, []);
  const handleCollapse = useCallback(() => setIsCollapsed(true), []);
  const handleObjectiveMeasureLayout = useCallback(
    (e: { nativeEvent: { layout: { height: number } } }) =>
      setObjectiveFullHeight(e.nativeEvent.layout.height),
    [],
  );

  useEffect(() => {
    setIsDetailsExpanded(false);
    setObjectiveFullHeight(0);
  }, [goal.objective]);
  const handleEditGoal = useCallback(() => onEdit(goal.objective), [onEdit, goal.objective]);

  const objectiveCollapsedMaxHeight = Math.round(FONT_SIZE.base * 1.4) * 2;
  const objectiveMeasured = objectiveFullHeight > 0;
  const objectiveNeedsExpansion =
    objectiveMeasured && objectiveFullHeight > objectiveCollapsedMaxHeight + 1;

  if (isCollapsed) {
    return (
      <View style={styles.goalCollapsedRow}>
        <Pressable
          style={styles.goalCollapsedPill}
          onPress={handleExpand}
          accessibilityRole="button"
          accessibilityLabel={t("composer.goal.show")}
          testID="composer-goal-restore"
        >
          <Text style={styles.goalBadge}>{t("composer.goal.active")}</Text>
        </Pressable>
      </View>
    );
  }

  const reference = isPaused ? goal.updatedAt : goal.createdAt;
  const elapsed = formatGoalElapsed(Math.max(0, now - new Date(reference).getTime()));
  return (
    <View style={styles.goalRow} testID="composer-goal-banner">
      <View style={styles.goalHeaderRow}>
        <GoalStatusIcon active={!isPaused} />
        <Text style={isPaused ? styles.goalBadgePaused : styles.goalBadge} accessibilityRole="text">
          {isPaused ? t("composer.goal.paused") : t("composer.goal.active")}
        </Text>
        <Text style={styles.goalElapsed}>{elapsed}</Text>
        <View style={styles.goalActions}>
          <Pressable
            style={styles.goalActionButton}
            onPress={handleEditGoal}
            accessibilityRole="button"
            accessibilityLabel={t("composer.goal.edit")}
          >
            <ThemedPencil size={ICON_SIZE.sm} uniProps={iconForegroundMutedMapping} />
          </Pressable>
          {objectiveNeedsExpansion && (
            <Pressable
              style={styles.goalActionButton}
              onPress={handleToggleObjectiveExpanded}
              accessibilityRole="button"
              accessibilityLabel={
                isDetailsExpanded
                  ? t("composer.goal.collapseObjective")
                  : t("composer.goal.expandObjective")
              }
            >
              <ThemedInfo size={ICON_SIZE.sm} uniProps={iconForegroundMutedMapping} />
            </Pressable>
          )}
          {goal.status === "paused" ? (
            <Pressable
              style={styles.goalActionButton}
              onPress={onResume}
              accessibilityRole="button"
              accessibilityLabel={t("composer.goal.resume")}
              testID="composer-goal-resume"
            >
              <ThemedPlay size={ICON_SIZE.sm} uniProps={iconForegroundMutedMapping} />
            </Pressable>
          ) : (
            <Pressable
              style={styles.goalActionButton}
              onPress={onPause}
              accessibilityRole="button"
              accessibilityLabel={t("composer.goal.pause")}
              testID="composer-goal-pause"
            >
              <ThemedPause size={ICON_SIZE.sm} uniProps={iconForegroundMutedMapping} />
            </Pressable>
          )}
          <Pressable
            style={styles.goalActionButton}
            onPress={onStop}
            accessibilityRole="button"
            accessibilityLabel={t("composer.goal.stop")}
            testID="composer-goal-stop"
          >
            <ThemedSquare size={ICON_SIZE.sm} uniProps={iconForegroundMutedMapping} />
          </Pressable>
          <Pressable
            style={styles.goalActionButton}
            onPress={handleCollapse}
            accessibilityRole="button"
            accessibilityLabel={t("composer.goal.collapse")}
          >
            <ThemedMinus size={ICON_SIZE.sm} uniProps={iconForegroundMutedMapping} />
          </Pressable>
        </View>
      </View>
      <View style={styles.goalObjectiveMeasureWrapper}>
        <View style={styles.goalObjectiveMeasureHidden} onLayout={handleObjectiveMeasureLayout}>
          <Text style={styles.goalText} selectable>
            {goal.objective}
          </Text>
        </View>
        <View
          style={[
            styles.goalObjectiveOuter,
            !isDetailsExpanded && (objectiveFullHeight === 0 || objectiveNeedsExpansion)
              ? styles.goalObjectiveCollapsedClip
              : null,
          ]}
        >
          <Text
            style={styles.goalText}
            selectable
            numberOfLines={isDetailsExpanded || !objectiveNeedsExpansion ? undefined : 2}
            ellipsizeMode="tail"
          >
            {goal.objective}
          </Text>
        </View>
      </View>
    </View>
  );
}

interface ImageAttachmentPillProps {
  attachment: Extract<ComposerAttachment, { kind: "image" }>;
  index: number;
  disabled: boolean;
  onOpen: (attachment: ComposerAttachment) => void;
  onRemove: (index: number) => void;
  openLabel: string;
  removeLabel: string;
}

function ImageAttachmentPill({
  attachment,
  index,
  disabled,
  onOpen,
  onRemove,
  openLabel,
  removeLabel,
}: ImageAttachmentPillProps) {
  const handleOpen = useCallback(() => {
    onOpen(attachment);
  }, [onOpen, attachment]);
  const handleRemove = useCallback(() => {
    onRemove(index);
  }, [onRemove, index]);
  return (
    <AttachmentPill
      testID="composer-image-attachment-pill"
      onOpen={handleOpen}
      onRemove={handleRemove}
      openAccessibilityLabel={openLabel}
      removeAccessibilityLabel={removeLabel}
      disabled={disabled}
    >
      <AttachmentThumbnail metadata={attachment.metadata} />
    </AttachmentPill>
  );
}

interface GithubAttachmentPillProps {
  attachment: Extract<
    ComposerAttachment,
    { kind: "forge_change_request" | "forge_issue" | "github_pr" | "github_issue" }
  >;
  index: number;
  disabled: boolean;
  onOpen: (attachment: ComposerAttachment) => void;
  onRemove: (index: number) => void;
  openLabel: (kind: string, numberLabel: string) => string;
  removeLabel: (kind: string, numberLabel: string) => string;
}

function GithubAttachmentPill({
  attachment,
  index,
  disabled,
  onOpen,
  onRemove,
  openLabel,
  removeLabel,
}: GithubAttachmentPillProps) {
  const item = attachment.item;
  const presentation = getForgePresentation(item.forge ?? "github");
  const isChangeRequest = item.kind === "change_request";
  const kindLabel = isChangeRequest ? presentation.changeRequestAbbrev : "issue";
  const subtitleKind = isChangeRequest ? presentation.changeRequestAbbrev : "Issue";
  const numberPrefix = isChangeRequest ? presentation.numberPrefix : presentation.issueNumberPrefix;
  const handleOpen = useCallback(() => {
    onOpen(attachment);
  }, [onOpen, attachment]);
  const handleRemove = useCallback(() => {
    onRemove(index);
  }, [onRemove, index]);
  return (
    <AttachmentPill
      testID="composer-github-attachment-pill"
      onOpen={handleOpen}
      onRemove={handleRemove}
      openAccessibilityLabel={openLabel(kindLabel, `${numberPrefix}${item.number}`)}
      removeAccessibilityLabel={removeLabel(kindLabel, `${numberPrefix}${item.number}`)}
      disabled={disabled}
    >
      <AttachmentLabel
        icon={isChangeRequest ? githubPrPillIcon : githubIssuePillIcon}
        title={item.title}
        subtitle={`${subtitleKind} ${numberPrefix}${item.number}`}
      />
    </AttachmentPill>
  );
}

interface FileAttachmentPillProps {
  attachment: Extract<ComposerAttachment, { kind: "file" }>;
  index: number;
  disabled: boolean;
  onRemove: (index: number) => void;
  removeLabel: string;
}

function FileAttachmentPill({
  attachment,
  index,
  disabled,
  onRemove,
  removeLabel,
}: FileAttachmentPillProps) {
  const { t } = useTranslation();
  const handleRemove = useCallback(() => {
    onRemove(index);
  }, [onRemove, index]);
  const fileName = attachment.attachment.fileName;
  return (
    <AttachmentPill
      testID="composer-file-attachment-pill"
      onOpen={noopCallback}
      onRemove={handleRemove}
      openAccessibilityLabel={fileName}
      removeAccessibilityLabel={removeLabel}
      disabled={disabled}
    >
      <AttachmentLabel
        icon={filePillIcon}
        title={fileName}
        subtitle={getFileTypeLabel(fileName) ?? t("message.attachments.file")}
      />
    </AttachmentPill>
  );
}

function QuoteAttachmentPill({
  attachment,
  index,
  disabled,
  onRemove,
  removeLabel,
}: {
  attachment: Extract<ComposerAttachment, { kind: "quote" }>;
  index: number;
  disabled: boolean;
  onRemove: (index: number) => void;
  removeLabel: string;
}) {
  const handleRemove = useCallback(() => {
    onRemove(index);
  }, [onRemove, index]);
  return (
    <View style={styles.quotePill} testID="composer-quote-attachment-pill">
      <ThemedMessageSquare size={14} uniProps={iconForegroundMutedMapping} />
      <Text numberOfLines={1} style={styles.quotePillText}>
        {`"${attachment.text}"`}
      </Text>
      <Pressable
        onPress={handleRemove}
        disabled={disabled}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={removeLabel}
        style={styles.quotePillRemove}
      >
        <ThemedX size={12} uniProps={iconForegroundMutedMapping} />
      </Pressable>
    </View>
  );
}

interface WorkspaceFileAttachmentPillProps {
  attachment: WorkspaceFileComposerAttachment;
  index: number;
  disabled: boolean;
  onRemove: (index: number) => void;
  removeLabel: string;
}

function WorkspaceFileAttachmentPill({
  attachment,
  index,
  disabled,
  onRemove,
  removeLabel,
}: WorkspaceFileAttachmentPillProps) {
  const handleRemove = useCallback(() => {
    onRemove(index);
  }, [index, onRemove]);
  const fileName = attachment.path.split("/").pop() ?? attachment.path;
  return (
    <AttachmentPill
      testID="composer-workspace-file-attachment-pill"
      onOpen={noopCallback}
      onRemove={handleRemove}
      openAccessibilityLabel={fileName}
      removeAccessibilityLabel={removeLabel}
      disabled={disabled}
    >
      <AttachmentLabel
        icon={filePillIcon}
        title={fileName}
        subtitle={getWorkspaceFileAttachmentSubtitle(attachment)}
      />
    </AttachmentPill>
  );
}

interface GithubPickerOptionProps {
  label: string;
  testID: string;
  active: boolean;
  selected: boolean;
  item: ForgeSearchItem;
  onToggle: (item: ForgeSearchItem) => void;
}

function GithubPickerOption({
  label,
  testID,
  active,
  selected,
  item,
  onToggle,
}: GithubPickerOptionProps) {
  const handlePress = useCallback(() => {
    onToggle(item);
  }, [onToggle, item]);
  const leadingSlot = useMemo(
    () =>
      item.kind === "change_request" ? (
        <ThemedGitPullRequest size={ICON_SIZE.sm} uniProps={iconForegroundMutedMapping} />
      ) : (
        <ThemedCircleDot size={ICON_SIZE.sm} uniProps={iconForegroundMutedMapping} />
      ),
    [item.kind],
  );
  return (
    <ComboboxItem
      testID={testID}
      label={label}
      selected={selected}
      active={active}
      onPress={handlePress}
      leadingSlot={leadingSlot}
    />
  );
}

interface ComposerProps {
  agentId: string;
  serverId: string;
  workspaceId?: string | null;
  isPaneFocused: boolean;
  onSubmitMessage?: (payload: MessagePayload) => Promise<void>;
  onClientSlashCommand?: (command: ClientSlashCommand) => Promise<void>;
  /** When true, the submit button is enabled even without text or images (e.g. external attachment selected). */
  hasExternalContent?: boolean;
  /** When true, the composer can submit even with no text or attachments. */
  allowEmptySubmit?: boolean;
  /** Optional accessibility label for the primary submit button. */
  submitButtonAccessibilityLabel?: string;
  /** Optional testID for the primary submit button. */
  submitButtonTestID?: string;
  submitIcon?: "arrow" | "return";
  /** Externally controlled loading state. When true, disables the submit button. */
  isSubmitLoading?: boolean;
  /**
   * Set by drafts that are still creating their agent. Sends made while
   * `isSubmitLoading` is true are queued here instead of being dropped, and the
   * input stays editable. The draft moves the queue onto the agent on creation.
   */
  draftQueueKey?: string;
  /** When true, waits for pasted forge links to resolve before enabling submit. */
  waitForForgeAutoAttachOnSubmit?: boolean;
  submitBehavior?: "clear" | "preserve-and-lock";
  /** When true, blurs the input immediately when submitting. */
  blurOnSubmit?: boolean;
  textSource: ComposerTextSource;
  onChangeText: (text: string) => void;
  textReplacement: TextReplacement;
  attachments: UserComposerAttachment[];
  attachmentScopeKeys?: readonly string[];
  onOpenWorkspaceAttachment?: (attachment: WorkspaceComposerAttachment) => void;
  onChangeAttachments: (updater: AttachmentListUpdater) => void;
  onForgeChangeRequestDetected?: () => void;
  onForgeChangeRequestAutoAttach?: (item: ForgeSearchItem) => void;
  cwd: string;
  clearDraft: (lifecycle: "sent" | "abandoned") => void;
  /** Externally controlled submission error for draft/create flows. */
  submissionError?: string | null;
  /** When true, auto-focuses the text input on web. */
  autoFocus?: boolean;
  /** Changing this value requests focus again while autoFocus remains true. */
  autoFocusKey?: string;
  /** Callback to expose a focus function to parent components (desktop only). */
  onFocusInput?: (focus: () => void) => void;
  /** Draft context for listing commands before an agent exists. Omitted for running agents. */
  commandDraft?: DraftCommandTarget;
  /** Called when a message is about to be sent (any path: keyboard, dictation, queued). */
  onMessageSent?: () => void;
  onComposerHeightChange?: (height: number) => void;
  onAttentionInputFocus?: () => void;
  onAttentionPromptSend?: () => void;
  /** Controlled agent controls rendered in input area (draft flows). */
  agentControls?: DraftAgentControlsProps;
  /** Extra styles merged onto the message input wrapper (e.g. elevated background). */
  inputWrapperStyle?: import("react-native").ViewStyle;
  /** Optional panel/container layout breakpoint. Defaults to the screen breakpoint. */
  isCompactLayout?: boolean;
  /**
   * What this composer is for. Terminal drops the chat-agent affordances and
   * uses the terminal font; see `@/composer/input-mode`. Callers set the mode
   * and nothing else — never branch on it at the call site.
   */
  inputMode?: ComposerInputMode;
  /** Renders the current text as static text on the same surface, for content there is nothing to type into. */
  readOnly?: boolean;
  /** Replaces the submit icon with this label, still inside the composer's own toolbar row. */
  submitLabel?: string;
  /** Overrides the mode's default placeholder, for text only the caller can build. */
  placeholder?: string;
  /**
   * The host that also lays out the dock and chrome shares this session so its
   * fullscreen state and the composer's agree. Defaults to the tab's session for
   * `inputMode`.
   */
  editingSession?: ComposerEditingSession;
}

const EMPTY_ARRAY: readonly QueuedMessage[] = [];
const StableMessageInput = memo(MessageInput);

interface ComposerAutocompleteHandle {
  onKeyPress: (event: ComposerKeyPressEvent) => boolean;
}

function ComposerAutocompleteBinding({
  text,
  cursor,
  recall,
  configuration,
  inputRef,
  children,
  anchorStyle,
  show,
  ref,
}: {
  text: ComposerTextSource;
  cursor: StoreApi<number>;
  recall: ComposerRecall;
  configuration: Omit<
    Parameters<typeof useAgentAutocomplete>[0],
    "userInput" | "cursorIndex" | "onAutocompleteApplied"
  >;
  inputRef: React.RefObject<MessageInputRef | null>;
  children: React.ReactNode;
  anchorStyle: React.ComponentProps<typeof View>["style"];
  show: boolean;
  ref: React.Ref<ComposerAutocompleteHandle>;
}) {
  const userInput = useSyncExternalStore(text.subscribe, text.getSnapshot, text.getSnapshot);
  const cursorIndex = useStore(cursor);
  const autocomplete = useAgentAutocomplete({
    ...configuration,
    userInput,
    cursorIndex: Math.min(cursorIndex, userInput.length),
    onAutocompleteApplied: () => inputRef.current?.focus(),
  });
  // A recalled message is sent as is; its leading `/command` must not open the picker.
  const isShown = show && !recall.isShowing(userInput);
  const handleKeyPress = autocomplete.onKeyPress;
  useImperativeHandle(ref, () => ({ onKeyPress: (event) => isShown && handleKeyPress(event) }), [
    isShown,
    handleKeyPress,
  ]);
  const selectOption = autocomplete.onSelectOption;
  const onSelect = useCallback(
    (option: AutocompleteOption) => selectOption(option, inputRef.current?.getInputSnapshot()),
    [selectOption, inputRef],
  );
  return (
    <ComposerAutocomplete
      visible={autocomplete.isVisible && isShown}
      anchorStyle={anchorStyle}
      options={autocomplete.options}
      selectedIndex={autocomplete.selectedIndex}
      onSelect={onSelect}
      status={autocomplete.status}
    >
      {children}
    </ComposerAutocomplete>
  );
}

function ComposerForgeBinding({
  text,
  configuration,
  ref,
  onResolvingChange,
}: {
  text: ComposerTextSource;
  configuration: Omit<Parameters<typeof useComposerForgeAutoAttach>[0], "text">;
  ref: React.Ref<ReturnType<typeof useComposerForgeAutoAttach>>;
  onResolvingChange: (resolving: boolean) => void;
}) {
  const value = useSyncExternalStore(text.subscribe, text.getSnapshot, text.getSnapshot);
  const binding = useComposerForgeAutoAttach({ ...configuration, text: value });
  useImperativeHandle(ref, () => binding, [binding]);
  useLayoutEffect(
    () => onResolvingChange(binding.isResolving),
    [binding.isResolving, onResolvingChange],
  );
  return null;
}

interface ComposerCancelButtonProps {
  discGlyphSize: number;
  cancelButtonStyle: (state: PressableStateCallbackType) => object[];
  handleCancelAgent: () => void;
  isConnected: boolean;
  isCancellingAgent: boolean;
  agentInterruptKeys: ReturnType<typeof useShortcutKeys>;
  t: TFunction;
}

function ComposerCancelButton({
  discGlyphSize,
  cancelButtonStyle,
  handleCancelAgent,
  isConnected,
  isCancellingAgent,
  agentInterruptKeys,
  t,
}: ComposerCancelButtonProps) {
  const accessibilityLabel = isCancellingAgent
    ? t("composer.cancel.cancelingAgent")
    : t("composer.cancel.stopAgent");
  const icon = isCancellingAgent ? (
    <LoadingSpinner size="small" color="white" />
  ) : (
    <Square size={discGlyphSize} color="white" fill="white" />
  );
  const shortcutNode = agentInterruptKeys ? <Shortcut chord={agentInterruptKeys} /> : null;
  return (
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        onPress={handleCancelAgent}
        disabled={!isConnected || isCancellingAgent}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        style={cancelButtonStyle}
      >
        <View style={styles.cancelButtonDisc}>{icon}</View>
      </TooltipTrigger>
      <TooltipContent side="top" align="center" offset={8}>
        <View style={styles.tooltipRow}>
          <Text style={styles.tooltipText}>{t("composer.cancel.interrupt")}</Text>
          {shortcutNode}
        </View>
      </TooltipContent>
    </Tooltip>
  );
}

interface ComposerVoiceModeButtonProps {
  glyph: ToolbarGlyph;
  handleToggleRealtimeVoice: () => void;
  isConnected: boolean;
  isVoiceSwitching: boolean;
  realtimeVoiceButtonStyle: (
    state: PressableStateCallbackType & { hovered?: boolean },
  ) => (object | undefined)[];
  voiceToggleKeys: ReturnType<typeof useShortcutKeys>;
  t: TFunction;
}

/** Whether voice mode can take the trailing disc; MessageInput decides when it does. */
function offersVoiceMode(input: {
  isVoiceModeForAgent: boolean;
  hasAgent: boolean;
  isAgentRunning: boolean;
  showVoice: boolean;
}): boolean {
  return input.showVoice && !input.isVoiceModeForAgent && input.hasAgent && !input.isAgentRunning;
}

function ComposerVoiceModeButton({
  glyph,
  handleToggleRealtimeVoice,
  isConnected,
  isVoiceSwitching,
  realtimeVoiceButtonStyle,
  voiceToggleKeys,
  t,
}: ComposerVoiceModeButtonProps) {
  const shortcutNode = voiceToggleKeys ? <Shortcut chord={voiceToggleKeys} /> : null;
  const renderTriggerContent = useCallback(
    ({ hovered }: PressableStateCallbackType & { hovered?: boolean }) => {
      const colorMapping =
        toolbarGlyphTone(glyph, Boolean(hovered)) === "foreground"
          ? iconForegroundMapping
          : iconForegroundMutedMapping;
      return (
        <View style={styles.voiceModeDisc}>
          {isVoiceSwitching ? (
            <LoadingSpinner size="small" color="white" />
          ) : (
            <ThemedAudioLines
              size={glyph.size}
              strokeWidth={glyph.strokeWidth}
              uniProps={colorMapping}
            />
          )}
        </View>
      );
    },
    [glyph, isVoiceSwitching],
  );
  return (
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        onPress={handleToggleRealtimeVoice}
        disabled={!isConnected || isVoiceSwitching}
        accessibilityLabel={t("composer.voice.enableVoiceMode")}
        accessibilityRole="button"
        style={realtimeVoiceButtonStyle}
      >
        {renderTriggerContent}
      </TooltipTrigger>
      <TooltipContent side="top" align="center" offset={8}>
        <View style={styles.tooltipRow}>
          <Text style={styles.tooltipText}>{t("composer.voice.voiceMode")}</Text>
          {shortcutNode}
        </View>
      </TooltipContent>
    </Tooltip>
  );
}

// A plugin modal can refuse to close; the request then tries the cursor anyway and settles.
const OVERLAY_CLOSE_TIMEOUT_MS = 1_000;

function closedWithin(closed: Promise<void>, timeoutMs: number): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<void>((resolve) => {
    timeout = setTimeout(resolve, timeoutMs);
  });
  return Promise.race([closed, expired]).finally(() => clearTimeout(timeout));
}

/** Only the agent list can cover a screen outside a workspace: the Explorer lives in the workspace. */
function isMobilePanelCoveringHost(target: MobilePanelView, host: PaneHost | null): boolean {
  if (target === "agent-list") return true;
  if (host === null) return false;
  return target !== (host === "explorer" ? "file-explorer" : "agent");
}

export function Composer({ isPaneFocused, ...props }: ComposerProps) {
  // A compact overlay panel (agent list, explorer) covers the pane without taking its
  // focus. The composer gives up input from the moment the user asks for the panel,
  // not when its motion settles, so the exit action and autocomplete never race it.
  // Pane focus stays put, so the keyboard the panel dismisses is a blur in the
  // user's own pane: closing the panel does not bring focus back.
  const isCompact = useIsCompactFormFactor();
  const paneHost = usePaneHost();
  const mobilePanelTarget = usePanelStore((state) => state.mobilePanel.target);
  const coveredByOverlayPanel = isCompact && isMobilePanelCoveringHost(mobilePanelTarget, paneHost);
  // Search from the sidebar uses the center pane as its context.
  const commandCenterPanel = mobilePanelTarget === "agent-list" ? "agent" : mobilePanelTarget;
  const coveredForCommandCenter =
    isCompact && isMobilePanelCoveringHost(commandCenterPanel, paneHost);
  return (
    <ComposerKeyboardScopeProvider
      isPaneFocused={isPaneFocused}
      isActiveComposer={isPaneFocused && !coveredByOverlayPanel}
      isCommandCenterTarget={isPaneFocused && !coveredForCommandCenter}
    >
      <OverlayDismissalScope>
        <RenderProfile id="ComposerContent">
          <ComposerContent {...props} />
        </RenderProfile>
      </OverlayDismissalScope>
    </ComposerKeyboardScopeProvider>
  );
}

type ComposerContentProps = Omit<ComposerProps, "isPaneFocused">;

const ComposerContent = memo(ComposerContentImpl);

// oxlint-disable-next-line complexity
function ComposerContentImpl({
  agentId,
  serverId,
  workspaceId,
  onSubmitMessage,
  onClientSlashCommand,
  hasExternalContent = false,
  allowEmptySubmit = false,
  submitButtonAccessibilityLabel,
  submitButtonTestID,
  submitIcon = "arrow",
  isSubmitLoading = false,
  draftQueueKey,
  waitForForgeAutoAttachOnSubmit = false,
  submitBehavior = "clear",
  blurOnSubmit = false,
  textSource,
  onChangeText,
  textReplacement,
  attachments,
  attachmentScopeKeys = EMPTY_ATTACHMENT_SCOPE_KEYS,
  onOpenWorkspaceAttachment,
  onChangeAttachments,
  onForgeChangeRequestDetected,
  onForgeChangeRequestAutoAttach,
  cwd,
  clearDraft,
  submissionError,
  autoFocus = false,
  autoFocusKey,
  onFocusInput,
  commandDraft,
  onMessageSent,
  onComposerHeightChange,
  onAttentionInputFocus,
  onAttentionPromptSend,
  agentControls,
  inputWrapperStyle,
  isCompactLayout: isCompactLayoutOverride,
  inputMode = "chat",
  editingSession: providedEditingSession,
  readOnly = false,
  submitLabel,
  placeholder,
}: ComposerContentProps) {
  const mode = resolveComposerInputMode(inputMode);
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const agentDirectoryStatus = useHostRuntimeAgentDirectoryStatus(serverId);
  const toast = useToast();
  const { updatePreferences } = useFormPreferences();
  const toastErrorRef = useRef(toast.error);
  toastErrorRef.current = toast.error;
  const voice = useVoiceOptional();
  const voiceToggleKeys = useShortcutKeys("voice-toggle");
  const agentInterruptKeys = useShortcutKeys("agent-interrupt");
  const isDictationReady = useIsDictationReady({
    serverId,
    isConnected,
    agentDirectoryStatus,
  });

  const { settings: appSettings } = useAppSettings();

  const agentState = useSessionStore(useShallow(buildAgentStateSelector(serverId, agentId)));

  // A draft has no agent to queue behind yet, so it keeps its own queue until
  // creation hands it the real one.
  const isDraftCreating = Boolean(draftQueueKey) && isSubmitLoading;
  const draftQueuedMessages = useDraftQueue(draftQueueKey ?? "");
  const queuedMessagesRaw = useSessionStore((state) =>
    state.sessions[serverId]?.queuedMessages?.get(agentId),
  );
  const queuedMessages = isDraftCreating ? draftQueuedMessages : (queuedMessagesRaw ?? EMPTY_ARRAY);

  const setQueuedMessages = useSessionStore((state) => state.setQueuedMessages);
  const markQueuedMessageRemoved = useSessionStore((state) => state.markQueuedMessageRemoved);
  const restoreQueuedMessage = useSessionStore((state) => state.restoreQueuedMessage);
  const supportsAgentMessageQueue = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.agentMessageQueue === true,
  );

  const isCompactFormFactor = useIsCompactFormFactor();
  const isCompactLayout = resolveCompactLayout(isCompactLayoutOverride, isCompactFormFactor);
  const controlSizing = controlSizingForLayout(isCompactFormFactor);
  const toolbarGlyph = toolbarGlyphsFor(controlSizing).icon;
  const discGlyphSize = TOOLBAR_DISC_GLYPH_SIZES[controlSizing];
  const isDesktopWebBreakpoint = resolveIsDesktopWebBreakpoint(isCompactFormFactor);
  const { finePointer: hasFinePointer } = usePointerCapabilities();
  const isDesktopLayout = resolveIsDesktopWebBreakpoint(isCompactLayout);
  const messagePlaceholder = resolveMessagePlaceholder(inputMode, isDesktopLayout, t, placeholder);
  const _hasText = useSyncExternalStore(
    textSource.subscribe,
    () => textSource.getSnapshot().trim().length > 0,
    () => textSource.getSnapshot().trim().length > 0,
  );
  const inlineChipKey = useSyncExternalStore(
    textSource.subscribe,
    () => inlineChipIdKey(textSource.getSnapshot()),
    () => inlineChipIdKey(textSource.getSnapshot()),
  );
  const setUserInput = onChangeText;
  const workspaceAttachments = useWorkspaceAttachmentsForScopes(attachmentScopeKeys);
  const {
    selectedAttachments,
    buildOutgoingAttachments,
    removeAttachment,
    openAttachment,
    beginSubmit,
    clearSentAttachments,
    completeSubmit,
    resetSuppression,
  } = composerWorkspaceAttachment.useBinding({
    normalAttachments: attachments,
    workspaceAttachments,
    onOpenWorkspaceAttachment,
  });
  const setSelectedAttachments = onChangeAttachments;
  const checkoutStatusQuery = useCheckoutStatusQuery({ serverId, cwd });
  const supportsForgeSearch = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.forgeSearch === true,
  );
  const forgeAutoAttachRef = useRef<ReturnType<typeof useComposerForgeAutoAttach>>(null);
  const [isForgeResolving, setIsForgeResolving] = useState(false);
  const forgeConfiguration = useMemo(
    () => ({
      remoteUrl: resolveCheckoutRemoteUrl(checkoutStatusQuery.status),
      attachments,
      client,
      isConnected,
      serverId,
      cwd,
      supportsForgeSearch,
      setAttachments: setSelectedAttachments,
      onChangeRequestDetected: onForgeChangeRequestDetected,
      onChangeRequestAdded: onForgeChangeRequestAutoAttach,
    }),
    [
      checkoutStatusQuery.status,
      attachments,
      client,
      isConnected,
      serverId,
      cwd,
      supportsForgeSearch,
      setSelectedAttachments,
      onForgeChangeRequestDetected,
      onForgeChangeRequestAutoAttach,
    ],
  );
  const cursor = useMemo(() => createStore<number>(() => 0), []);
  const cursorPublication = useMemo(
    () => new AfterPaintPublication<number>((position) => cursor.setState(position)),
    [cursor],
  );
  useEffect(() => () => cursorPublication.cancel(), [cursorPublication]);
  const autocompleteRef = useRef<ComposerAutocompleteHandle>(null);
  const recall = useMemo(() => new ComposerRecall(), []);
  const [isProcessing, setIsProcessing] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<PendingFileAttachment[]>([]);
  const nextPendingFileId = useRef(0);
  const isUploadingFile = pendingFiles.length > 0;
  const [pendingNativeImagePastes, setPendingNativeImagePastes] = useState(0);
  const editingSession = useComposerEditingSession(inputMode, providedEditingSession);
  const isFullscreen = useComposerFullscreen(editingSession);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isMessageInputFocused, setIsMessageInputFocused] = useState(false);
  const [isGithubPickerOpen, setIsGithubPickerOpen] = useState(false);
  const [githubSearchQuery, setGithubSearchQuery] = useState("");
  const [lightboxMetadata, setLightboxMetadata] = useState<AttachmentMetadata | null>(null);
  const attachButtonRef = useRef<View | null>(null);
  const messageInputRef = useRef<MessageInputRef>(null);
  const pluginAttachments = usePluginAttachmentPicker({
    serverId,
    client,
    connected: isConnected,
    attachments,
    onChangeAttachments: setSelectedAttachments,
    anchorRef: attachButtonRef,
  });
  const pluginClientSlashCommands = usePluginClientSlashCommands({
    serverId,
    workspaceId,
    agentId,
  });
  const skillDraftConfig = resolveDraftQueryConfig(commandDraft);
  const skillCommandsQuery = useAgentCommandsQuery({
    serverId,
    agentId,
    enabled: shouldListCommandsForComposer({
      serverId,
      agentId,
      hasReadyDraftConfig: skillDraftConfig !== undefined,
    }),
    draftConfig: skillDraftConfig,
  });
  // The provider command list is the historical source of highlighted names,
  // but it is empty for agents that do not report skills and in a fresh draft.
  // The host's skill catalogue keeps the highlighter working in both cases.
  const skillManagementSupported = useHostFeature(serverId, "skillManagement");
  const hostSkillsQuery = useFetchQuery<AgentSkillsStatus, Error>({
    queryKey: ["host", serverId, "agent-skills"],
    queryFn: () => {
      if (!client) throw new Error(t("settings.host.skills.unavailable"));
      return client.getAgentSkillsStatus();
    },
    enabled: skillManagementSupported && client !== null && isConnected,
    retry: false,
    dataShape: "value",
    staleTimeMs: 60_000,
  });
  const hostSkillNames = useMemo(() => {
    const status = hostSkillsQuery.data;
    if (!status) return [];
    const names = new Set<string>(status.available);
    for (const name of status.installed) names.add(name);
    for (const skill of status.global ?? []) names.add(skill.name);
    return [...names];
  }, [hostSkillsQuery.data]);
  const skillNames = useMemo(
    () =>
      mergeHighlightedCommandNames([
        highlightedCommandNames(skillCommandsQuery.commands),
        INLINE_DAEMON_COMMAND_NAMES,
        pluginClientSlashCommands.map((command) => command.name),
        hostSkillNames,
      ]),
    [skillCommandsQuery.commands, pluginClientSlashCommands, hostSkillNames],
  );
  const isComposerLocked = resolveIsComposerLocked(
    submitBehavior,
    isSubmitLoading && !isDraftCreating,
  );
  const keyboardHandlerIdRef = useRef(
    `message-input:${serverId}:${agentId}:${Math.random().toString(36).slice(2)}`,
  );

  const replaceUserInput = useCallback(
    (text: string, selection?: { start: number; end: number }) => {
      if (messageInputRef.current) {
        messageInputRef.current.replaceText(text, selection);
        return;
      }
      onChangeText(text);
    },
    [onChangeText],
  );

  const insertUserInput = useCallback(
    (text: string) => {
      const input = messageInputRef.current;
      if (!input) {
        onChangeText(textSource.getSnapshot() + text);
        return;
      }
      const inserted = insertAtSelection(input.getInputSnapshot(), text);
      input.replaceText(inserted.text, inserted.selection);
    },
    [onChangeText, textSource],
  );
  const isInputLive = useIsInputLive(messageInputRef);
  const isPanelActive = useRetainedPanelActive();
  const { isActiveComposer } = useComposerKeyboardScope();
  const inputRevealed = isPanelActive && isActiveComposer;
  const isActiveComposerRef = useRef(isActiveComposer);
  isActiveComposerRef.current = isActiveComposer;
  const isInputRevealed = useCallback(
    () => isInputLive() && isActiveComposerRef.current,
    [isInputLive],
  );
  const dismissOverlays = useDismissOverlays();
  const latestFocusRef = useRef<Promise<void> | null>(null);
  const takeInputFocus = useCallback(
    (options?: ComposerFocusOptions) => {
      const isFocused = () => messageInputRef.current?.isFocused() ?? false;
      const place = () => {
        messageInputRef.current?.focus();
        if (options?.selection) messageInputRef.current?.setSelection(options.selection);
      };
      // The sheets, menus and modals this composer opened would otherwise cover the cursor, or take
      // focus back as they close.
      const request: Promise<void> = closedWithin(dismissOverlays(), OVERLAY_CLOSE_TIMEOUT_MS).then(
        () => {
          // A newer request decides where the cursor goes, and this one ends with it.
          const latest = latestFocusRef.current;
          if (latest && latest !== request) return latest;
          if (isNative) {
            place();
            // A native input refuses focus without saying so, such as while dictation holds it.
            if (!isFocused()) throw new Error("The composer input could not take focus.");
            return;
          }
          return new Promise<void>((resolve, reject) => {
            focusWithRetries({
              focus: place,
              isFocused,
              deferInitialAttempt: true,
              onSuccess: resolve,
              onTimeout: () => reject(new Error("The composer input could not take focus.")),
            });
          });
        },
      );
      latestFocusRef.current = request;
      return request;
    },
    [dismissOverlays],
  );
  const isComposerLockedRef = useRef(isComposerLocked);
  isComposerLockedRef.current = isComposerLocked;
  const composerInput = useMemo<ComposerInput>(
    () => ({
      locked: isComposerLocked,
      isLocked: () => isComposerLockedRef.current,
      isLive: isInputLive,
      revealed: inputRevealed,
      isRevealed: isInputRevealed,
      isFocused: () => messageInputRef.current?.isFocused() ?? false,
      focus: takeInputFocus,
      textSource,
      setText: replaceUserInput,
      insertText: insertUserInput,
      attachments,
      changeAttachments: setSelectedAttachments,
    }),
    [
      attachments,
      inputRevealed,
      insertUserInput,
      isComposerLocked,
      isInputLive,
      isInputRevealed,
      replaceUserInput,
      setSelectedAttachments,
      takeInputFocus,
      textSource,
    ],
  );

  const runClientSlashCommand = useCallback(
    (command: ClientSlashCommand): boolean => {
      if (command.execution !== "immediate" || !onClientSlashCommand) {
        return false;
      }

      if (blurOnSubmit) {
        messageInputRef.current?.blur();
      }
      clearDraft("sent");
      replaceUserInput("");
      setSelectedAttachments([]);
      resetSuppression();
      setSendError(null);
      setIsProcessing(true);
      void onClientSlashCommand(command)
        .catch((error) => {
          console.error("[Composer] Failed to run client slash command:", error);
          setSendError(error instanceof Error ? error.message : String(error));
        })
        .finally(() => {
          setIsProcessing(false);
        });
      return true;
    },
    [
      blurOnSubmit,
      clearDraft,
      onClientSlashCommand,
      resetSuppression,
      setSelectedAttachments,
      replaceUserInput,
    ],
  );

  const runPluginClientSlashCommand = useCallback(
    (resolved: { command: (typeof pluginClientSlashCommands)[number]; args: string }): boolean => {
      if (blurOnSubmit) messageInputRef.current?.blur();
      clearDraft("sent");
      replaceUserInput("");
      setSelectedAttachments([]);
      resetSuppression();
      setSendError(null);
      executePluginClientSlashCommand({
        command: resolved.command,
        args: resolved.args,
        onError(error) {
          console.error("[Composer] Failed to run plugin client slash command:", error);
          toastErrorRef.current(error instanceof Error ? error.message : String(error));
        },
      });
      return true;
    },
    [blurOnSubmit, clearDraft, replaceUserInput, resetSuppression, setSelectedAttachments],
  );

  const { pickImages } = useImageAttachmentPicker();
  const { pickFiles } = useFilePicker();
  const agentIdRef = useRef(agentId);
  const sendAgentMessageRef = useRef<
    | ((
        agentId: string,
        text: string,
        attachments: ComposerAttachment[],
        activeTurnBehavior: "interrupt" | "steer",
        messageId?: string,
      ) => Promise<void>)
    | null
  >(null);
  const onSubmitMessageRef = useRef(onSubmitMessage);

  const addImages = useCallback(
    (images: ImageAttachment[]) => {
      setSelectedAttachments((prev) => [
        ...prev,
        ...images.map((metadata) => ({ kind: "image" as const, metadata })),
      ]);
    },
    [setSelectedAttachments],
  );

  const addFiles = useCallback(
    (files: UserComposerAttachment[]) => {
      setSelectedAttachments((prev) => [...prev, ...files]);
    },
    [setSelectedAttachments],
  );

  const focusInput = useCallback(() => {
    void takeInputFocus().catch(() => undefined);
  }, [takeInputFocus]);

  const handleWorkspaceFileDropped = useCallback(
    (payload: WorkspaceFileDragPayload) => {
      if (!workspaceId) {
        return;
      }
      const attachment = resolveWorkspaceFileDrop({ payload, serverId, workspaceId });
      if (!attachment) {
        return;
      }
      setSelectedAttachments((current) => appendWorkspaceFileAttachment(current, attachment));
      focusInput();
    },
    [focusInput, serverId, setSelectedAttachments, workspaceId],
  );

  useEffect(() => {
    onFocusInput?.(focusInput);
  }, [focusInput, onFocusInput]);

  const submitMessage = useCallback(
    async (text: string, submitAttachments: ComposerAttachment[], messageId?: string) => {
      onMessageSent?.();
      if (onSubmitMessageRef.current) {
        await onSubmitMessageRef.current({ text, attachments: submitAttachments, cwd });
        return;
      }
      if (!sendAgentMessageRef.current) {
        throw new Error(t("workspace.terminal.hostDisconnected"));
      }
      await sendAgentMessageRef.current(
        agentIdRef.current,
        text,
        submitAttachments,
        appSettings.sendBehavior === "steer" ? "steer" : "interrupt",
        messageId,
      );
    },
    [appSettings.sendBehavior, cwd, onMessageSent, t],
  );

  useEffect(() => {
    agentIdRef.current = agentId;
  }, [agentId]);

  useEffect(() => {
    sendAgentMessageRef.current = async (
      targetAgentId: string,
      text: string,
      sendAttachments: ComposerAttachment[],
      activeTurnBehavior: "interrupt" | "steer",
      messageId?: string,
    ) => {
      if (!client) {
        throw new Error(t("workspace.terminal.hostDisconnected"));
      }

      // A staged target is committed here, by the first message after the pick:
      // porting archives this agent, so doing it on pick would replace the
      // conversation before the user sent anything.
      const pendingSwitch = takeProviderSwitch(serverId, targetAgentId);
      const currentAgent = useSessionStore.getState().sessions[serverId]?.agents.get(targetAgentId);
      const currentProvider = currentAgent?.provider ?? "";
      const currentModelId = resolveCurrentModelId(currentAgent);
      if (pendingSwitch) {
        startPortingActivity(serverId, targetAgentId, {
          toProvider: pendingSwitch.kind === "router" ? "router" : pendingSwitch.provider,
        });
      }
      let applied: AppliedStagedTarget = {
        client,
        serverId,
        agentId: targetAgentId,
        switched: false,
      };
      try {
        if (pendingSwitch) {
          try {
            applied = await applyStagedTarget({
              client,
              serverId,
              agentId: targetAgentId,
              workspaceId: workspaceId ?? null,
              pending: pendingSwitch,
              currentProvider,
              currentModelId,
              persistPreference: (nextProvider, nextModelId) =>
                updatePreferences((current) =>
                  mergeProviderPreferences({
                    preferences: current,
                    provider: nextProvider as AgentProvider,
                    updates: { model: nextModelId || undefined },
                  }),
                ),
            });
          } catch (error) {
            stageProviderSwitch(serverId, targetAgentId, pendingSwitch);
            throw error;
          }
        }

        const sentMessage = await dispatchComposerAgentMessage({
          client: applied.client,
          agentId: applied.agentId,
          text,
          attachments: sendAttachments,
          attachmentSubmitFormat: resolveComposerAttachmentSubmitFormat({
            supportsForgeAttachments: supportsForgeSearch,
          }),
          encodeImages,
          submission: createMessageSubmissionWriter(applied.serverId),
          activeTurnBehavior,
          activeTurnId:
            activeTurnBehavior === "steer"
              ? (selectAgentTurnPresentation(
                  useSessionStore.getState().sessions[applied.serverId],
                  applied.agentId,
                ).turnId ?? undefined)
              : undefined,
          ...(messageId ? { messageId } : {}),
        });
        usePendingComposerSendStore.getState().remember({
          serverId: applied.serverId,
          agentId: applied.agentId,
          send: {
            clientMessageId: sentMessage.clientMessageId,
            text,
            attachments: sendAttachments,
          },
        });
        onAttentionPromptSend?.();
        // Navigate only after the triggering message landed: the destination agent
        // is loaded and its timeline seeded by then, so the new chat does not open
        // empty while the port is still running. Until this point the previous chat
        // stays on screen with a loading porting marker.
        if (applied.switched) {
          navigateToAgent({
            serverId: applied.serverId,
            agentId: applied.agentId,
            workspaceId: workspaceId ?? undefined,
          });
          void applied.finish?.().catch((error: unknown) => {
            console.warn("[Composer] failed to archive the ported source agent", error);
          });
        }
      } finally {
        if (pendingSwitch) {
          finishPortingActivity(serverId, targetAgentId);
        }
      }
    };
  }, [
    appSettings.sendBehavior,
    client,
    onAttentionPromptSend,
    serverId,
    supportsForgeSearch,
    t,
    updatePreferences,
    workspaceId,
  ]);

  useEffect(() => {
    onSubmitMessageRef.current = onSubmitMessage;
  }, [onSubmitMessage]);

  const hasActiveTurn = useSessionStore(
    (state) => selectAgentTurnPresentation(state.sessions[serverId], agentId).isActive,
  );
  const isCancellingAgent = useSessionStore(
    (state) => selectAgentTurnPresentation(state.sessions[serverId], agentId).isCancelling,
  );
  const isAgentRunning = hasActiveTurn;
  // Queueing behind a permission prompt would strand the message: the turn is
  // parked until the request is answered.
  const hasPendingPermission = useSessionStore((state) => {
    const pendingPermissions = state.sessions[serverId]?.pendingPermissions;
    if (!pendingPermissions) return false;
    for (const permission of pendingPermissions.values()) {
      if (permission.agentId === agentId) return true;
    }
    return false;
  });
  const activeSendBehavior = resolveActiveSendBehavior(
    appSettings.sendBehavior,
    hasPendingPermission,
  );
  const hasAgent = agentState.status !== null;
  const supportsNextMessageSuggestion = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.nextMessageSuggestion === true,
  );
  const [suggestedText, setSuggestedText] = useState<string | null>(null);
  const wasAgentRunningRef = useRef(false);
  const suggestionFetchKeyRef = useRef<string | null>(null);
  const suggestionFetchCountRef = useRef(0);
  const handleAcceptSuggestedText = useCallback(() => {
    setSuggestedText(null);
  }, []);
  useEffect(() => {
    const wasRunning = wasAgentRunningRef.current;
    wasAgentRunningRef.current = hasActiveTurn;
    if (hasActiveTurn) {
      setSuggestedText(null);
      return;
    }
    if (!wasRunning || !hasAgent || !client || !supportsNextMessageSuggestion) return;
    suggestionFetchCountRef.current += 1;
    if (readOnly || isDraftCreating) return;
    if (textSource.getSnapshot().trim().length > 0) return;
    const fetchKey = `${agentId}:${suggestionFetchCountRef.current}`;
    if (suggestionFetchKeyRef.current === fetchKey) return;
    suggestionFetchKeyRef.current = fetchKey;
    let cancelled = false;
    void (async () => {
      try {
        const suggestion = await client.suggestNextMessage(agentId);
        if (!cancelled && suggestion) setSuggestedText(suggestion);
      } catch {
        return;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    agentId,
    client,
    hasActiveTurn,
    hasAgent,
    isDraftCreating,
    readOnly,
    supportsNextMessageSuggestion,
    textSource,
  ]);
  useEffect(() => {
    if (_hasText) setSuggestedText(null);
  }, [_hasText]);

  const persistQueue = useCallback(() => {
    if (!client || !supportsAgentMessageQueue) return;
    const items = useSessionStore.getState().sessions[serverId]?.queuedMessages.get(agentId) ?? [];
    void persistQueueWithReplicas({ source: { serverId, agentId }, client, items }).catch(
      (error) => {
        console.error("[Composer] Failed to persist message queue", error);
      },
    );
  }, [agentId, client, serverId, supportsAgentMessageQueue]);

  const queueWriter = useMemo<QueueWriter>(() => {
    if (draftQueueKey) {
      return createDraftQueueWriter({ key: draftQueueKey, agentId });
    }
    return {
      read: (id) => useSessionStore.getState().sessions[serverId]?.queuedMessages?.get(id) ?? [],
      write: (updater) => {
        setQueuedMessages(serverId, updater);
        persistQueue();
      },
      markRemoved: (id, messageId) => markQueuedMessageRemoved(serverId, id, messageId),
      restore: (id, messageId) => restoreQueuedMessage(serverId, id, messageId),
    };
  }, [
    agentId,
    draftQueueKey,
    markQueuedMessageRemoved,
    persistQueue,
    restoreQueuedMessage,
    serverId,
    setQueuedMessages,
  ]);

  const queueMessage = useCallback(
    (queuedMessage: string, queuedAttachments: ComposerAttachment[]) => {
      const result = queueComposerMessage({
        agentId,
        text: queuedMessage,
        attachments: queuedAttachments,
        queue: queueWriter,
      });
      if (!result.queued) return;

      replaceUserInput("");
      setSelectedAttachments([]);
      resetSuppression();
      clearSentAttachments(queuedAttachments);
      // Turns already drain on idle. A closed harness never "stops running", so
      // kick drain here or the queued prompt sits until some later stop event.
      if (!isAgentRunning && !draftQueueKey) {
        getHostRuntimeStore().drainQueuedAgentMessage(serverId, agentId);
      }
    },
    [
      agentId,
      clearSentAttachments,
      draftQueueKey,
      isAgentRunning,
      queueWriter,
      resetSuppression,
      serverId,
      setSelectedAttachments,
      replaceUserInput,
    ],
  );

  const sendMessageWithContent = useCallback(
    async (
      outgoingMessage: string,
      outgoingAttachments: ComposerAttachment[],
      forceSend?: boolean,
    ) => {
      const result = await submitAgentInput({
        message: outgoingMessage,
        attachments: outgoingAttachments,
        hasExternalContent,
        allowEmptySubmit,
        forceSend,
        // Queueing during creation must clear the composer: the text now lives in
        // the draft queue, so preserving it would keep two copies of one message.
        submitBehavior: isDraftCreating ? "clear" : submitBehavior,
        // Draft creation and a cold harness have no turn to steer. Queue instead
        // of blocking sendAgentMessage on ensureAgentLoaded.
        isAgentRunning: shouldQueueAgentInput({
          hasActiveTurn: isAgentRunning,
          isDraftCreating,
          agentStatus: agentState.status,
        }),
        // Parent-managed submits are still valid submit paths even when the
        // transport is disconnected, because the parent decides the failure mode.
        canSubmit: Boolean(sendAgentMessageRef.current || onSubmitMessageRef.current),
        queueMessage: ({ message: queuedText, attachments: queuedAttachments }) => {
          queueMessage(queuedText, queuedAttachments);
        },
        submitMessage: async ({ message: submitText, attachments: submitAttachments }) => {
          if (submitBehavior !== "preserve-and-lock") {
            beginSubmit(submitAttachments);
          }
          await submitMessage(submitText, submitAttachments);
        },
        clearDraft,
        setUserInput: replaceUserInput,
        setAttachments: (nextAttachments) => {
          setSelectedAttachments(composerWorkspaceAttachment.userAttachmentsOnly(nextAttachments));
        },
        setSendError: submissionError === undefined ? setSendError : () => undefined,
        setIsProcessing,
        onSubmitError: (error) => {
          console.error("[AgentInput] Failed to send message:", error);
        },
        failedToSendMessage: t("composer.errors.failedToSend"),
      });
      if (result === "failed" && draftQueueKey) {
        // Creation failed, so the messages queued for it have no destination.
        // Hand them back after `submitAgentInput` restored the failed message.
        const restored = restoreDraftQueueToComposer({
          key: draftQueueKey,
          currentText: outgoingMessage,
          currentAttachments: outgoingAttachments,
        });
        if (restored) {
          replaceUserInput(restored.text);
          setSelectedAttachments(
            composerWorkspaceAttachment.userAttachmentsOnly(restored.attachments),
          );
        }
      }
      completeSubmit({
        result,
        outgoingAttachments,
      });
    },
    [
      agentState.status,
      allowEmptySubmit,
      beginSubmit,
      clearDraft,
      completeSubmit,
      draftQueueKey,
      hasExternalContent,
      isAgentRunning,
      isDraftCreating,
      queueMessage,
      setSelectedAttachments,
      replaceUserInput,
      submissionError,
      submitBehavior,
      submitMessage,
      t,
    ],
  );

  const handleSubmit = useCallback(
    (payload: MessagePayload) => {
      const outgoingAttachments = buildOutgoingAttachments(attachments);
      const clientSlashCommand = resolveClientSlashCommand({
        text: payload.text,
        hasAttachments: outgoingAttachments.length > 0,
      });
      if (clientSlashCommand && runClientSlashCommand(clientSlashCommand)) {
        return;
      }
      const pluginSlashCommand = resolvePluginClientSlashCommand({
        text: payload.text,
        hasAttachments: outgoingAttachments.length > 0,
        commands: pluginClientSlashCommands,
      });
      if (pluginSlashCommand && runPluginClientSlashCommand(pluginSlashCommand)) return;

      if (blurOnSubmit && !isDraftCreating) {
        messageInputRef.current?.blur();
      }
      void sendMessageWithContent(payload.text, outgoingAttachments, payload.forceSend);
    },
    [
      attachments,
      blurOnSubmit,
      buildOutgoingAttachments,
      isDraftCreating,
      runClientSlashCommand,
      pluginClientSlashCommands,
      runPluginClientSlashCommand,
      sendMessageWithContent,
    ],
  );

  const handlePickImage = useCallback(async () => {
    const newImages = await pickAndPersistImages({
      pickImages,
      persister: composerImageAttachmentPersister,
    });
    if (newImages.length === 0) return;
    addImages(newImages);
  }, [addImages, pickImages]);

  const handlePasteImage = useCallback(async () => {
    try {
      const newImages = await pickAndPersistImages({
        pickImages: async () => {
          const image = await readClipboardImage(Clipboard);
          return image ? [image] : null;
        },
        persister: composerImageAttachmentPersister,
      });
      if (newImages.length === 0) {
        toastErrorRef.current(t("composer.errors.noClipboardImage"));
        return;
      }
      addImages(newImages);
    } catch (error) {
      console.error("[Composer] Failed to paste clipboard image:", error);
      toastErrorRef.current(t("composer.errors.pasteImageFailed"));
    }
  }, [addImages, t]);

  const handleNativePasteImages = useCallback(
    (files: readonly NativePastedFile[]) => {
      setPendingNativeImagePastes((pending) => pending + 1);
      void pickAndPersistImages({
        pickImages: async () => normalizeNativePastedImages(files),
        persister: composerImageAttachmentPersister,
      })
        .then((newImages) => {
          if (newImages.length > 0) {
            addImages(newImages);
          }
          return undefined;
        })
        .catch((error) => {
          console.error("[Composer] Failed to persist pasted image:", error);
          toastErrorRef.current(t("composer.errors.pasteImageFailed"));
        })
        .finally(() => {
          setPendingNativeImagePastes((pending) => Math.max(0, pending - 1));
        });
    },
    [addImages, t],
  );

  const uploadSelectedFiles = useCallback(
    async (files: SelectedFile[]) => {
      if (files.length === 0) return;
      if (!client) {
        toastErrorRef.current(t("composer.errors.daemonClientDisconnected"));
        return;
      }

      const placeholders = files.map((file) => ({ id: nextPendingFileId.current++, file }));
      setPendingFiles((pending) => [...pending, ...placeholders]);
      try {
        const uploaded = await uploadFileAttachments({ client, files });
        addFiles(uploaded);
      } catch (error) {
        console.error("[Composer] Failed to upload file:", error);
        toastErrorRef.current(
          error instanceof Error ? error.message : t("composer.errors.uploadFailed"),
        );
      } finally {
        setPendingFiles((pending) => pending.filter((entry) => !placeholders.includes(entry)));
      }
    },
    [addFiles, client, t],
  );

  const handlePickFile = useCallback(async () => {
    if (!client) {
      toastErrorRef.current(t("composer.errors.daemonClientDisconnected"));
      return;
    }
    try {
      const files = await pickFiles();
      if (!files) return;
      await uploadSelectedFiles(files);
    } catch (error) {
      console.error("[Composer] Failed to upload file:", error);
      toastErrorRef.current(
        error instanceof Error ? error.message : t("composer.errors.uploadFailed"),
      );
    }
  }, [client, pickFiles, t, uploadSelectedFiles]);

  const handleGenericFilesDropped = useCallback(
    async (items: DroppedItem[]) => {
      try {
        const files = droppedItemsToSelectedFiles(items);
        if (files.length === 0) return;
        if (!client || !isConnected) {
          toastErrorRef.current(t("composer.errors.daemonClientDisconnected"));
          return;
        }
        await uploadSelectedFiles(files);
      } catch (error) {
        console.error("[Composer] Failed to upload dropped files:", error);
        toastErrorRef.current(
          error instanceof Error ? error.message : t("composer.errors.uploadFailed"),
        );
      }
    },
    [client, isConnected, t, uploadSelectedFiles],
  );

  const handleRemoveAttachment = useCallback(
    (index: number) => {
      forgeAutoAttachRef.current?.markForgeAttachmentRemoved(selectedAttachments[index]);
      const didRemoveWorkspaceAttachment = removeAttachment({
        selectedAttachments,
        index,
      });
      if (didRemoveWorkspaceAttachment) {
        return;
      }
      setSelectedAttachments((prev) =>
        removeComposerAttachmentAtIndex({ attachments: prev, index, deleteAttachments }),
      );
    },
    [removeAttachment, selectedAttachments, setSelectedAttachments],
  );

  const handleOpenAttachment = useCallback(
    (attachment: ComposerAttachment) => {
      openComposerAttachment({
        attachment,
        setLightboxMetadata,
        openWorkspaceAttachment: openAttachment,
        openExternalUrl: (url) => {
          void openExternalUrl(url);
        },
      });
    },
    [openAttachment],
  );

  const handleCancelAgent = useCallback(() => {
    const targetAgentId = agentIdRef.current;
    const cancellation = cancelComposerAgent({
      client,
      agentId: targetAgentId,
      isAgentRunning,
      isCancellingAgent,
      isConnected,
    });
    if (!cancellation) return;
    const requestId = getHostRuntimeStore().beginAgentCancellation(serverId, targetAgentId);
    void cancellation
      .catch((error) => {
        const message = resolveErrorMessage(error);
        if (message && message.trim().length > 0) {
          toastErrorRef.current(message);
        }
      })
      .finally(() => {
        getHostRuntimeStore().settleAgentCancellation(serverId, targetAgentId, requestId);
      });
    messageInputRef.current?.focus();
  }, [client, isAgentRunning, isCancellingAgent, isConnected, serverId]);

  const focusMessageInputForKeyboardAction = useCallback(() => {
    focusMessageInputWithPlatformStrategy(messageInputRef);
  }, []);

  const isVoiceModeForAgent = resolveIsVoiceModeForAgent(voice, serverId, agentId);

  const handleToggleRealtimeVoice = useCallback(() => {
    attemptStartRealtimeVoice({
      voice,
      isConnected,
      hasAgent,
      serverId,
      agentId,
      toastErrorRef,
    });
  }, [agentId, hasAgent, isConnected, serverId, voice]);

  const handleDeleteQueuedMessage = useCallback(
    (id: string) => {
      removeQueuedComposerMessage({
        agentId,
        messageId: id,
        queue: queueWriter,
      });
    },
    [agentId, queueWriter],
  );

  const handleEditQueuedMessage = useCallback(
    (id: string) => {
      const result = editQueuedComposerMessage({
        agentId,
        messageId: id,
        queue: queueWriter,
      });
      if (!result) return;
      replaceUserInput(result.text);
      setSelectedAttachments(result.attachments);
      focusMessageInputWithPlatformStrategy(messageInputRef);
    },
    [agentId, queueWriter, replaceUserInput, setSelectedAttachments],
  );

  const handleSendQueuedNow = useCallback(
    async (id: string) => {
      // A creating draft has nothing to deliver to yet; the queue drains on handoff.
      if (isDraftCreating) return;
      if (!sendAgentMessageRef.current && !onSubmitMessageRef.current) return;
      // Reuse the regular send path; server-side send atomically interrupts any active run.
      const result = await sendQueuedComposerMessageNow({
        agentId,
        messageId: id,
        queue: queueWriter,
        submitMessage: ({ text, attachments: queuedAttachments, messageId }) =>
          submitMessage(text, queuedAttachments, messageId),
        failedToSendMessage: t("composer.errors.failedToSend"),
      });
      if (result.status === "failed") {
        setSendError(result.errorMessage);
      }
    },
    [agentId, isDraftCreating, queueWriter, submitMessage, t],
  );

  const handleQueue = useCallback(
    (payload: MessagePayload) => {
      const outgoingAttachments = buildOutgoingAttachments(attachments);
      const clientSlashCommand = resolveClientSlashCommand({
        text: payload.text,
        hasAttachments: outgoingAttachments.length > 0,
      });
      if (clientSlashCommand && runClientSlashCommand(clientSlashCommand)) {
        return;
      }
      const pluginSlashCommand = resolvePluginClientSlashCommand({
        text: payload.text,
        hasAttachments: outgoingAttachments.length > 0,
        commands: pluginClientSlashCommands,
      });
      if (pluginSlashCommand && runPluginClientSlashCommand(pluginSlashCommand)) return;
      queueMessage(payload.text, outgoingAttachments);
    },
    [
      attachments,
      buildOutgoingAttachments,
      pluginClientSlashCommands,
      queueMessage,
      runClientSlashCommand,
      runPluginClientSlashCommand,
    ],
  );

  // An open autocomplete owns the arrows; otherwise they may recall sent messages.
  const handleCommandKeyPress = useCallback(
    (event: ComposerKeyPressEvent) => {
      if (autocompleteRef.current?.onKeyPress(event)) return true;
      const recalledText = recall.handleKeyPress(event, () =>
        selectAgentSentMessages(useSessionStore.getState().sessions[serverId], agentId),
      );
      if (recalledText === null) return false;
      event.preventDefault();
      replaceUserInput(recalledText);
      return true;
    },
    [agentId, recall, replaceUserInput, serverId],
  );

  const cancelButtonStyle = useCallback(
    (state: PressableStateCallbackType) =>
      buildCancelButtonStyle(state.pressed, isConnected, isCancellingAgent),
    [isConnected, isCancellingAgent],
  );

  const isVoiceSwitching = voice?.isVoiceSwitching ?? false;
  const voiceButtonDisabled = !isConnected || isVoiceSwitching;
  const realtimeVoiceButtonStyle = useCallback(
    (state: PressableStateCallbackType & { hovered?: boolean }) =>
      buildRealtimeVoiceButtonStyle(state.pressed, voiceButtonDisabled),
    [voiceButtonDisabled],
  );

  const activeActionContent = useMemo(
    () => (
      <ComposerCancelButton
        discGlyphSize={discGlyphSize}
        cancelButtonStyle={cancelButtonStyle}
        handleCancelAgent={handleCancelAgent}
        isConnected={isConnected}
        isCancellingAgent={isCancellingAgent}
        agentInterruptKeys={agentInterruptKeys}
        t={t}
      />
    ),
    [
      agentInterruptKeys,
      discGlyphSize,
      cancelButtonStyle,
      handleCancelAgent,
      isCancellingAgent,
      isConnected,
      t,
    ],
  );

  const voiceModeContent = useMemo(
    () =>
      offersVoiceMode({
        isVoiceModeForAgent,
        hasAgent,
        isAgentRunning,
        showVoice: mode.showVoice,
      }) ? (
        <View style={styles.rightControls}>
          <ComposerVoiceModeButton
            glyph={toolbarGlyph}
            handleToggleRealtimeVoice={handleToggleRealtimeVoice}
            isConnected={isConnected}
            isVoiceSwitching={isVoiceSwitching}
            realtimeVoiceButtonStyle={realtimeVoiceButtonStyle}
            voiceToggleKeys={voiceToggleKeys}
            t={t}
          />
        </View>
      ) : null,
    [
      toolbarGlyph,
      handleToggleRealtimeVoice,
      hasAgent,
      isAgentRunning,
      isConnected,
      isVoiceModeForAgent,
      isVoiceSwitching,
      mode.showVoice,
      realtimeVoiceButtonStyle,
      t,
      voiceToggleKeys,
    ],
  );

  const beforeVoiceContent = useMemo(
    () =>
      hasAgent ? (
        <View style={styles.contextWindowMeterSlot}>
          <ContextWindowMeter
            serverId={serverId}
            agentId={agentId}
            maxTokens={agentState.contextWindowMaxTokens}
            usedTokens={agentState.contextWindowUsedTokens}
            totalCostUsd={agentState.totalCostUsd}
            toolbarRing={TOOLBAR_RINGS[controlSizing]}
          />
        </View>
      ) : null,
    [
      hasAgent,
      serverId,
      agentId,
      agentState.contextWindowMaxTokens,
      agentState.contextWindowUsedTokens,
      agentState.totalCostUsd,
      controlSizing,
    ],
  );

  const hasGithubAttachment = useMemo(
    () =>
      selectedAttachments.some(
        (attachment) =>
          attachment.kind === "forge_change_request" ||
          attachment.kind === "forge_issue" ||
          attachment.kind === "github_pr" ||
          attachment.kind === "github_issue",
      ),
    [selectedAttachments],
  );
  // Composer stays mounted for each focused agent, so avoid a forge CLI call
  // until the forge-specific picker or attachment presentation is visible.
  const { forge } = useCheckoutPrStatusQuery({
    serverId,
    cwd,
    enabled: isConnected && cwd.trim().length > 0 && (isGithubPickerOpen || hasGithubAttachment),
  });
  const forgePresentation = useMemo(() => getForgePresentation(forge), [forge]);

  const githubSearchQueryTrimmed = githubSearchQuery.trim();
  const githubSearchResultsQuery = useForgeSearchQuery({
    client,
    serverId,
    cwd,
    query: githubSearchQueryTrimmed,
    supportsForgeSearch,
    enabled: resolveGithubSearchEnabled(isGithubPickerOpen, isConnected, cwd),
  });

  const githubSearchItemsRaw = githubSearchResultsQuery.data?.items;
  const githubSearchItems = useMemo(() => githubSearchItemsRaw ?? [], [githubSearchItemsRaw]);
  const githubSearchOptions: ComboboxOption[] = useMemo(
    () =>
      githubSearchItems.map((item) => {
        const presentation = getForgePresentation(item.forge ?? "github");
        const numberPrefix =
          item.kind === "change_request"
            ? presentation.numberPrefix
            : presentation.issueNumberPrefix;
        return {
          id: `${item.kind}:${item.number}`,
          label: `${numberPrefix}${item.number} ${item.title}`,
          description: githubSearchQueryTrimmed,
        };
      }),
    [githubSearchItems, githubSearchQueryTrimmed],
  );

  const attachmentMenuItems = useMemo<AttachmentMenuItem[]>(() => {
    const items: AttachmentMenuItem[] = [
      {
        id: "image",
        label: t("composer.attachments.addImage"),
        icon: <ThemedImageIcon size={ICON_SIZE.md} uniProps={iconForegroundMutedMapping} />,
        onSelect: () => {
          void handlePickImage();
        },
      },
    ];
    if (isNative) {
      items.push({
        id: "paste-image",
        label: t("composer.attachments.pasteImage"),
        icon: <ThemedClipboardPaste size={ICON_SIZE.md} uniProps={iconForegroundMutedMapping} />,
        onSelect: () => {
          void handlePasteImage();
        },
      });
    }
    items.push(
      {
        id: "github",
        label: t("composer.attachments.addIssueOrPr", {
          context: forgePresentation.changeRequestContext,
        }),
        icon: renderForgeAttachmentIcon(forgePresentation.icon),
        onSelect: () => {
          setIsGithubPickerOpen(true);
        },
      },
      ...pluginAttachments.menuItems,
      {
        id: "file",
        label: t("composer.attachments.addFile"),
        icon: <ThemedPaperclip size={ICON_SIZE.md} uniProps={iconForegroundMutedMapping} />,
        onSelect: () => {
          void handlePickFile();
        },
      },
    );
    return items;
  }, [
    forgePresentation,
    handlePasteImage,
    handlePickFile,
    handlePickImage,
    pluginAttachments.menuItems,
    t,
  ]);

  const handleToggleGithubItem = useCallback(
    (item: ForgeSearchItem) => {
      const nextAttachments = toggleForgeAttachmentFromPicker({
        current: attachments,
        item,
        markForgeAttachmentRemoved: (attachment) =>
          forgeAutoAttachRef.current?.markForgeAttachmentRemoved(attachment),
      });
      setSelectedAttachments(nextAttachments);
      setIsGithubPickerOpen(false);
      setGithubSearchQuery("");
    },
    [attachments, setSelectedAttachments, setGithubSearchQuery, setIsGithubPickerOpen],
  );

  const leftContent = useMemo(() => {
    const controls = renderLeftContent({
      agentControls,
      agentId,
      serverId,
      focusInput,
      isCompactLayout,
      showAgentControls: mode.showAgentControls,
      showToolbar: !isFullscreen,
    });
    return controls ? (
      <ComposerInputProvider value={composerInput}>{controls}</ComposerInputProvider>
    ) : null;
  }, [
    agentControls,
    agentId,
    composerInput,
    focusInput,
    isCompactLayout,
    isFullscreen,
    mode.showAgentControls,
    serverId,
  ]);

  const handleAttachButtonRef = useCallback((node: View | null) => {
    attachButtonRef.current = node;
  }, []);

  const handleSelectionChange = useCallback(
    (selection: { start: number; end: number }) => {
      if (isWeb) {
        cursorPublication.stage(selection.start);
      } else {
        cursor.setState(selection.start);
      }
    },
    [cursorPublication, cursor],
  );

  const handleFocusChange = useCallback(
    (focused: boolean) => {
      setIsMessageInputFocused(focused);
      if (focused) {
        onAttentionInputFocus?.();
      }
    },
    [onAttentionInputFocus],
  );

  const handleLightboxClose = useCallback(() => {
    setLightboxMetadata(null);
  }, []);
  const lightboxSource = useMemo<ImageLightboxSource | null>(
    () => (lightboxMetadata ? { type: "attachment", metadata: lightboxMetadata } : null),
    [lightboxMetadata],
  );

  const handleGithubPickerOpenChange = useCallback(
    (open: boolean) => {
      setIsGithubPickerOpen(open);
      if (!open) {
        setGithubSearchQuery("");
      }
    },
    [setGithubSearchQuery],
  );

  const renderGithubPickerOption = useCallback(
    ({ option, active }: { option: ComboboxOption; selected: boolean; active: boolean }) => {
      const item = findForgeItemByOption(githubSearchItems, option.id);
      if (!item) {
        return <View key={option.id} />;
      }
      const selected = isAttachmentSelectedForForgeItem(selectedAttachments, item);
      return (
        <GithubPickerOption
          key={option.id}
          testID={`composer-github-option-${option.id}`}
          label={option.label}
          selected={selected}
          active={active}
          item={item}
          onToggle={handleToggleGithubItem}
        />
      );
    },
    [githubSearchItems, selectedAttachments, handleToggleGithubItem],
  );

  // Fullscreen fills the dock slot: the chain down to the input stretches and drops
  // the inline padding, which the fullscreen presentation supplies itself.
  const inputAreaContainerStyle = useMemo(
    () => [
      styles.inputAreaContainer,
      isComposerLocked && styles.inputAreaLocked,
      isFullscreen && styles.inputAreaFullscreen,
    ],
    [isComposerLocked, isFullscreen],
  );
  const inputAreaContentStyle = useMemo(
    () => [styles.inputAreaContent, isFullscreen && styles.fullscreenFill],
    [isFullscreen],
  );
  const messageInputContainerStyle = useMemo(
    () => [styles.messageInputContainer, isFullscreen && styles.fullscreenFill],
    [isFullscreen],
  );

  const attachmentTray = useMemo(() => {
    // The chip id key is not an attachment. Reading it refreshes the tray when a paste becomes a chip.
    void inlineChipKey;
    return renderAttachmentTray({
      serverId,
      composerText: textSource.getSnapshot(),
      selectedAttachments,
      pendingFiles,
      isComposerLocked,
      handleOpenAttachment,
      handleRemoveAttachment,
      labels: {
        openImage: t("composer.attachments.openImage"),
        removeImage: t("composer.attachments.removeImage"),
        removeFile: t("composer.attachments.removeFile"),
        removeQuote: t("composer.attachments.removeQuote"),
        openGithub: (kind: string, numberLabel: string) =>
          t("composer.attachments.openGithub", { kind, number: numberLabel }),
        removeGithub: (kind: string, numberLabel: string) =>
          t("composer.attachments.removeGithub", { kind, number: numberLabel }),
      },
    });
  }, [
    handleOpenAttachment,
    handleRemoveAttachment,
    inlineChipKey,
    isComposerLocked,
    textSource,
    serverId,
    selectedAttachments,
    pendingFiles,
    t,
  ]);

  const handleReorderQueuedMessages = useCallback(
    (items: readonly QueuedMessage[]) => {
      reorderQueuedComposerMessages({
        agentId,
        orderedIds: items.map((item) => item.id),
        queue: queueWriter,
      });
    },
    [agentId, queueWriter],
  );

  const handleGoalEdit = useCallback(
    (objective: string) => {
      replaceUserInput(`/goal ${objective}`);
      messageInputRef.current?.focus();
    },
    [replaceUserInput],
  );

  const handleGoalPause = useCallback(() => {
    void sendMessageWithContent("/goal pause", [], true);
  }, [sendMessageWithContent]);

  const handleGoalResume = useCallback(() => {
    void sendMessageWithContent("/goal resume", [], true);
  }, [sendMessageWithContent]);

  const handleGoalStop = useCallback(() => {
    void sendMessageWithContent("/goal clear", [], true);
  }, [sendMessageWithContent]);

  const goalStrip = useMemo(
    () =>
      agentState.goal ? (
        <GoalBannerRow
          goal={agentState.goal}
          onEdit={handleGoalEdit}
          onPause={handleGoalPause}
          onResume={handleGoalResume}
          onStop={handleGoalStop}
        />
      ) : null,
    [agentState.goal, handleGoalEdit, handleGoalPause, handleGoalResume, handleGoalStop],
  );

  const handleChatSelected = useCallback(
    async (chat: { agentId: string; serverId: string }) => {
      // Chats from another host would need that host's client to build the
      // context; the picker only offers the current host, so this is a guard.
      if (!client || chat.serverId !== serverId) return;
      const scopeKey = attachmentScopeKeys[0];
      if (!scopeKey) {
        setSendError(t("agentAutocomplete.attachChatUnavailable"));
        return;
      }
      try {
        const attachment = await createChatMentionAttachment({
          client,
          serverId,
          agentId: chat.agentId,
          missingAttachmentMessage: t("agentAutocomplete.attachChatFailed"),
        });
        const current = messageInputRef.current?.getText() ?? textSource.getSnapshot();
        const next = updateInlineChipBody(current, attachment.id, attachment.attachment.text);
        if (next !== current) {
          const selection = messageInputRef.current?.getInputSnapshot().selection ?? {
            start: next.length,
            end: next.length,
          };
          replaceUserInput(next, preserveDisplaySelection(current, next, selection));
        }
        useWorkspaceAttachmentsStore.getState().addWorkspaceAttachment({ scopeKey, attachment });
        setSendError(null);
      } catch (error) {
        setSendError(
          error instanceof Error ? error.message : t("agentAutocomplete.attachChatFailed"),
        );
      }
    },
    [attachmentScopeKeys, client, replaceUserInput, serverId, t, textSource],
  );

  const autocompleteConfiguration = useMemo(
    () => ({
      setUserInput: replaceUserInput,
      serverId,
      agentId,
      draft: commandDraft,
      canExecuteClientSlashCommand: buildOutgoingAttachments(attachments).length === 0,
      onClientSlashCommand: runClientSlashCommand,
      pluginClientSlashCommands,
      onChatSelected: handleChatSelected,
    }),
    [
      replaceUserInput,
      serverId,
      agentId,
      commandDraft,
      buildOutgoingAttachments,
      attachments,
      runClientSlashCommand,
      pluginClientSlashCommands,
      handleChatSelected,
    ],
  );

  const isSubmitLoadingVisible =
    isProcessing || isSubmitLoading || isUploadingFile || pendingNativeImagePastes > 0;
  // A creating draft queues instead of blocking, so nothing about it disables the
  // composer: the send button keeps working and the input stays editable.
  const submitLoadingBlocksComposer = isSubmitLoadingVisible && !isDraftCreating;
  const isSubmitDisabled =
    submitLoadingBlocksComposer || (waitForForgeAutoAttachOnSubmit && isForgeResolving);

  // Disable drops while submitting/uploading: the submit path clears and restores attachments,
  // so a drop in that window would be lost or land on a locked draft. `disabled` hides the
  // backdrop and rejects the drop atomically, instead of accepting a drop with no feedback.
  useFileDrop(
    {
      onFiles: addImages,
      onGenericFiles: handleGenericFilesDropped,
      onWorkspaceFile: handleWorkspaceFileDropped,
    },
    { disabled: submitLoadingBlocksComposer },
  );

  // Focusing the composer on a touch screen raises the on-screen keyboard over the conversation.
  const messageInputAutoFocus = autoFocus && isDesktopWebBreakpoint && hasFinePointer;
  const submitLoadingPressHandler = isAgentRunning ? handleCancelAgent : undefined;
  const visibleSendError = submissionError ?? sendError;
  const sendErrorNode = useMemo(
    () =>
      visibleSendError ? (
        <Text accessibilityRole="alert" style={styles.sendErrorText}>
          {visibleSendError}
        </Text>
      ) : null,
    [visibleSendError],
  );
  const githubEmptyText = githubSearchResultsQuery.isFetching
    ? t("composer.github.searching")
    : t("composer.github.noResults");

  return (
    <>
      <ComposerKeyboardRegistration
        handlerId={keyboardHandlerIdRef.current}
        messageInputRef={messageInputRef}
        isAgentRunning={isAgentRunning}
        isCancellingAgent={isCancellingAgent}
        isConnected={isConnected}
        handleCancelAgent={handleCancelAgent}
        focusMessageInputForKeyboardAction={focusMessageInputForKeyboardAction}
        isMessageInputFocused={isMessageInputFocused}
      />
      <View
        style={
          isFullscreen ? animatedStaticStyles.fullscreenContainer : animatedStaticStyles.container
        }
      >
        <AttachmentLightbox source={lightboxSource} onClose={handleLightboxClose} />
        {/* Input area */}
        <View
          style={inputAreaContainerStyle}
          dataSet={isFullscreen ? undefined : CHAT_COLUMN_RAIL_DATASET}
        >
          <View style={inputAreaContentStyle}>
            {isFullscreen ? null : (
              <QueueTrack
                queuedMessages={queuedMessages}
                skillNames={skillNames}
                handleEditQueuedMessage={handleEditQueuedMessage}
                handleDeleteQueuedMessage={handleDeleteQueuedMessage}
                handleSendQueuedNow={handleSendQueuedNow}
                handleOpenAttachment={handleOpenAttachment}
                handleReorderQueuedMessages={handleReorderQueuedMessages}
                editLabel={t("composer.attachments.editQueuedMessage")}
                deleteLabel={t("composer.attachments.deleteQueuedMessage")}
                sendNowLabel={t("composer.attachments.sendQueuedMessageNow")}
                reorderLabel={t("composer.attachments.reorderQueuedMessage")}
              />
            )}
            {!isFullscreen && goalStrip}
            {!isFullscreen && sendErrorNode}

            <ComposerAutocompleteBinding
              text={textSource}
              cursor={cursor}
              recall={recall}
              inputRef={messageInputRef}
              anchorStyle={messageInputContainerStyle}
              show={mode.showAutocomplete && !isFullscreen}
              ref={autocompleteRef}
              configuration={autocompleteConfiguration}
            >
              <ComposerForgeBinding
                text={textSource}
                configuration={forgeConfiguration}
                ref={forgeAutoAttachRef}
                onResolvingChange={setIsForgeResolving}
              />

              {/* MessageInput handles everything: text, dictation, attachments, all buttons */}
              <RenderProfile id="MessageInput">
                <StableMessageInput
                  ref={messageInputRef}
                  editingSession={editingSession}
                  submissionError={sendErrorNode}
                  value={textSource.getSnapshot()}
                  onChangeText={setUserInput}
                  onSubmit={handleSubmit}
                  hasExternalContent={hasExternalContent}
                  allowEmptySubmit={allowEmptySubmit}
                  submitButtonAccessibilityLabel={submitButtonAccessibilityLabel}
                  submitButtonTestID={submitButtonTestID}
                  submitIcon={submitIcon}
                  isSubmitDisabled={isSubmitDisabled}
                  isSubmitLoading={isSubmitLoadingVisible && !isDraftCreating}
                  preserveHeightOnSubmit={submitBehavior === "preserve-and-lock"}
                  attachments={selectedAttachments}
                  cwd={cwd}
                  attachmentMenuItems={attachmentMenuItems}
                  onAttachButtonRef={handleAttachButtonRef}
                  onAddImages={addImages}
                  onPasteImages={handleNativePasteImages}
                  client={client}
                  isReadyForDictation={isDictationReady}
                  placeholder={messagePlaceholder}
                  autoFocus={messageInputAutoFocus}
                  autoFocusKey={`${serverId}:${agentId}:${autoFocusKey ?? ""}`}
                  disabled={submitLoadingBlocksComposer}
                  leftContent={leftContent}
                  beforeVoiceContent={beforeVoiceContent}
                  voiceModeContent={voiceModeContent}
                  activeActionContent={activeActionContent}
                  voiceServerId={serverId}
                  voiceAgentId={agentId}
                  isAgentRunning={isAgentRunning}
                  defaultSendBehavior={activeSendBehavior}
                  onQueue={handleQueue}
                  onSubmitLoadingPress={submitLoadingPressHandler}
                  onKeyPress={handleCommandKeyPress}
                  onSelectionChange={handleSelectionChange}
                  onFocusChange={handleFocusChange}
                  onHeightChange={onComposerHeightChange}
                  inputWrapperStyle={inputWrapperStyle}
                  attachmentSlot={attachmentTray}
                  inputMode={inputMode}
                  readOnly={readOnly}
                  skillNames={skillNames}
                  textReplacement={textReplacement}
                  submitLabel={submitLabel}
                  suggestedText={suggestedText}
                  onAcceptSuggestedText={handleAcceptSuggestedText}
                />
              </RenderProfile>
              <Combobox
                options={githubSearchOptions}
                value=""
                onSelect={noop}
                keepOpenOnSelect
                searchable
                searchPlaceholder={t("composer.github.searchPlaceholder", {
                  context: forgePresentation.changeRequestContext,
                })}
                title={t("composer.github.title", {
                  context: forgePresentation.changeRequestContext,
                })}
                open={isGithubPickerOpen}
                onOpenChange={handleGithubPickerOpenChange}
                onSearchQueryChange={setGithubSearchQuery}
                desktopPlacement="top-start"
                anchorRef={attachButtonRef}
                emptyText={githubEmptyText}
                renderOption={renderGithubPickerOption}
              />
              {pluginAttachments.picker}
            </ComposerAutocompleteBinding>
          </View>
        </View>
      </View>
    </>
  );
}

const animatedStaticStyles = RNStyleSheet.create({
  container: {
    flexDirection: "column",
    // Propagate the viewport's height constraint down to the scrolling input.
    flexShrink: 1,
    position: "relative",
  },
  fullscreenContainer: {
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    position: "relative",
  },
});

const styles = StyleSheet.create((theme: Theme) => ({
  borderSeparator: {
    height: theme.borderWidth[1],
    backgroundColor: theme.colors.border,
  },
  inputAreaContainer: {
    flexShrink: 1,
    position: "relative",
    minHeight: FOOTER_HEIGHT,
    marginHorizontal: "auto",
    alignItems: "center",
    width: "100%",
    overflow: "visible",
    paddingHorizontal: theme.spacing[4],
  },
  inputAreaLocked: {
    opacity: 0.6,
  },
  inputAreaFullscreen: {
    flex: 1,
    minHeight: 0,
    alignItems: "stretch",
    paddingHorizontal: 0,
  },
  fullscreenFill: {
    flex: 1,
    minHeight: 0,
    maxWidth: "100%",
  },
  inputAreaContent: {
    flexShrink: 1,
    width: "100%",
    maxWidth: theme.contentMaxWidth,
    gap: theme.spacing[3],
  },
  messageInputContainer: {
    flexShrink: 1,
    position: "relative",
    width: "100%",
    gap: theme.spacing[3],
  },
  cancelButton: {
    ...toolbarSlot(),
    alignItems: "center",
    justifyContent: "center",
  },
  cancelButtonDisc: {
    width: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.palette.red[600],
    alignItems: "center",
    justifyContent: "center",
  },
  rightControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: TOOLBAR_CONTROL_GAP,
  },
  contextWindowMeterSlot: {
    ...toolbarSlot(),
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  voiceModeDisc: {
    width: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surface3,
    alignItems: "center",
    justifyContent: "center",
  },
  realtimeVoiceButton: {
    ...toolbarSlot(),
    borderRadius: theme.borderRadius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  realtimeVoiceButtonActive: {
    backgroundColor: theme.colors.palette.green[600],
    borderColor: theme.colors.palette.green[800],
  },
  discPressed: {
    opacity: 0.7,
  },
  attachmentTray: {
    flexDirection: "row",
    gap: theme.spacing[2],
    flexWrap: "wrap",
  },
  quotePill: {
    maxWidth: 420,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    paddingLeft: theme.spacing[3],
    paddingRight: theme.spacing[2],
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surface1,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
  },
  quotePillText: {
    flexShrink: 1,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  quotePillRemove: {
    width: 20,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  tooltipRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  tooltipText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.popoverForeground,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  queueTrack: {
    flexDirection: "column",
    gap: theme.spacing[2],
  },
  goalRow: {
    flexDirection: "column",
    gap: theme.spacing[1],
    minWidth: 0,
    alignSelf: "stretch",
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    backgroundColor: theme.colors.surface1,
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
  },
  goalHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  goalElapsed: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  goalActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    marginLeft: "auto",
  },
  goalActionButton: {
    width: 28,
    height: 28,
    borderRadius: theme.borderRadius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  goalCollapsedRow: {
    flexDirection: "row",
  },
  goalCollapsedPill: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    borderRadius: theme.borderRadius.full,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  goalObjectiveOuter: {
    minWidth: 0,
    width: "100%",
  },
  goalObjectiveMeasureWrapper: {
    position: "relative" as const,
    width: "100%",
  },
  goalObjectiveMeasureHidden: {
    position: "absolute" as const,
    top: 0,
    left: 0,
    right: 0,
    opacity: 0,
    pointerEvents: "none" as const,
  },
  goalObjectiveCollapsedClip: {
    maxHeight: Math.round(theme.fontSize.base * 1.4) * 2,
    overflow: "hidden" as const,
  },
  goalText: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    ...(isWeb
      ? {
          lineHeight: Math.round(theme.fontSize.base * 1.4),
          overflowWrap: "anywhere" as const,
          wordBreak: "break-all" as const,
        }
      : {}),
  },
  goalBadge: {
    color: theme.colors.accent,
    fontSize: theme.fontSize.sm,
  },
  goalBadgePaused: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  queueItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    backgroundColor: theme.colors.surface1,
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    gap: theme.spacing[2],
  },
  queueDragHandle: {
    flex: 1,
    minWidth: 0,
  },
  queueText: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  queueActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  queueActionButton: {
    width: 32,
    height: 32,
    borderRadius: theme.borderRadius.full,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surface2,
  },
  queueSendButton: {
    backgroundColor: theme.colors.accent,
  },
  sendErrorText: {
    color: theme.colors.palette.red[500],
    fontSize: theme.fontSize.base,
  },
})) as unknown as Record<string, object>;

const ThemedAttachmentSpinner = withUnistyles(LoadingSpinner);
const ThemedPencil = withUnistyles(Pencil);
const ThemedTrash = withUnistyles(Trash2);
const ThemedArrowUp = withUnistyles(ArrowUp);
const ThemedGitPullRequest = withUnistyles(GitPullRequest);
const ThemedCircleDot = withUnistyles(CircleDot);
const ThemedAudioLines = withUnistyles(AudioLines);
const ThemedPaperclip = withUnistyles(Paperclip);
const ThemedImageIcon = withUnistyles(ImageIcon);
const ThemedClipboardPaste = withUnistyles(ClipboardPaste);
const ThemedFileText = withUnistyles(FileText);
const iconForegroundMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const iconForegroundMutedMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const iconAccentForegroundMapping = (theme: Theme) => ({ color: theme.colors.accentForeground });
const ThemedInfo = withUnistyles(Info);
const ThemedMinus = withUnistyles(Minus);
const ThemedPause = withUnistyles(Pause);
const ThemedPlay = withUnistyles(Play);
const ThemedSquare = withUnistyles(Square);
const ThemedMessageSquare = withUnistyles(MessageSquare);
const ThemedX = withUnistyles(X);

function renderForgeAttachmentIcon(icon: string): ReactElement {
  return (
    <ForgeBrandIcon iconKind={icon} size={ICON_SIZE.md} uniProps={iconForegroundMutedMapping} />
  );
}

const githubPrPillIcon = (
  <ThemedGitPullRequest size={ICON_SIZE.sm} uniProps={iconForegroundMutedMapping} />
);
const githubIssuePillIcon = (
  <ThemedCircleDot size={ICON_SIZE.sm} uniProps={iconForegroundMutedMapping} />
);
const filePillIcon = <ThemedFileText size={ICON_SIZE.sm} uniProps={iconForegroundMutedMapping} />;

const pendingFilePillIcon = (
  <ThemedAttachmentSpinner size={18} uniProps={iconForegroundMutedMapping} />
);
