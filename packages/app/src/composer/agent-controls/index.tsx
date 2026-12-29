import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { router } from "expo-router";
import {
  View,
  Pressable,
  Keyboard,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { useShallow } from "zustand/shallow";
import Settings2 from "lucide-react-native/icons/settings-2";
import { resolveForcedLiveModeId } from "@/agent-controls/policy";
import { ChatModeToggle } from "@/composer/agent-controls/chat-mode-toggle";
import { MaestroModeControl } from "@/composer/agent-controls/maestro-control";
import { readSelectOption, type ComposerOptionControls } from "@/agent-controls/option-controls";
import { formatThinkingOptionLabel } from "@/agent-controls/labels";
import { CombinedModelSelector } from "@/components/combined-model-selector";
import { useSelectedModelLabels } from "@/components/model-browser";
import {
  buildProviderSelectorProviders,
  buildSelectableProviderSelectorProviders,
  buildSelectorProvider,
  resolveSingleProviderSelectedModelLabel,
  type ProviderSelectorProvider,
} from "@/provider-selection/provider-selection";
import { resolveModelPriceTier } from "@/model-pricing/tier";
import {
  disabledModelIdsByProviderFromConfig,
  omitDisabledModels,
  type DisabledModelIdsByProvider,
} from "@getpaseo/protocol/disabled-models";
import {
  filterSelectableModels,
  resolveProviderSnapshotEntry,
} from "@/provider-selection/model-catalog";
import { useSessionStore } from "@/stores/session-store";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useHostFeature } from "@/runtime/host-features";
import { useAppSettings } from "@/hooks/use-settings";
import { getHostRuntimeStore, useHosts } from "@/runtime/host-runtime";
import { useDraftProviderOptions } from "@/hooks/use-draft-provider-options";
import { useKeyedState } from "@/hooks/use-keyed-state";
import { AfterWorkspaceSwitch } from "@/mobile-panels/switch-cover";
import { buildComposerTargetKey } from "@/composer/target-key";
import {
  clearStagedProviderSwitch,
  isStagedProviderSwitchInFlight,
  type SwitchDraft,
  useStagedProviderSwitch,
  useStagedProviderSwitchStore,
} from "@/composer/provider-switch";
import {
  setLiveAgentModel,
  setLiveAgentOptions,
  setLiveAgentThinkingOption,
} from "@/composer/agent-mutations";
import { resolveProviderDefinition } from "@/utils/provider-definitions";
import { mergeProviderPreferences, useFormPreferences } from "@/hooks/use-form-preferences";
import {
  AgentModeControl,
  useAgentModeCycleShortcut,
  useLiveAgentModeControl,
  type AgentModeControlValue,
} from "@/composer/agent-controls/mode-control";
import {
  WorkflowModeControl,
  useLiveWorkflowModeControl,
  type WorkflowModeControlValue,
} from "@/composer/agent-controls/workflow-mode-control";
import {
  MultitaskTaskTargetControl,
  useDraftMultitaskTaskTarget,
  useLiveMultitaskTaskTarget,
  type MultitaskTaskTargetBinding,
} from "@/composer/agent-controls/multitask-task-target-control";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import type {
  AgentOptionControl,
  JsonValue,
  ProviderOptions,
  ProviderSnapshotEntry,
  AgentMode,
  AgentModelDefinition,
  AgentProvider,
} from "@getpaseo/protocol/agent-types";
import type { AgentProviderDefinition } from "@getpaseo/protocol/provider-manifest";
import {
  getAgentControlHintKey,
  resolveAgentModelSelection,
} from "@/composer/agent-controls/utils";
import { COMPACT_CONTENT_WIDTH, useIsCompactFormFactor } from "@/constants/layout";
import { useViewportSnapshot } from "@/shell-layout/viewport-context";
import {
  controlSizingForLayout,
  TOOLBAR_CONTROL_GAP,
  toolbarGlyphColor,
  type ToolbarGlyphs,
  toolbarSlot,
} from "@/components/ui/control-geometry";
import { readMeasuredWidth } from "@/hooks/use-container-width";
import { useToast } from "@/contexts/toast-context";
import { toErrorMessage } from "@/utils/error-messages";
import {
  clearProviderSwitch,
  opencodeModelSwitchCrossesProvider,
  planProviderSwitch,
  resolveDisplayModelId,
  resolveDisplayProvider,
  resolveDisplayRouterId,
  stageProviderSwitch,
  updateStagedProviderModel,
  usePendingProviderSwitch,
} from "@/composer/agent-controls/pending-provider-switch";
import { showProviderNoticeToast } from "@/utils/provider-notice-toast";
import {
  useAgentControlCommandCenterActions,
  type AgentControlCommandCenterSource,
} from "@/command-center/agent-control-registration";
import { useShortcutKeys } from "@/keyboard";
import { useComposerKeyboardScope } from "@/composer/keyboard-scope";
import {
  composerToolbarGeometry,
  resolveComposerControlDensity,
  resolveComposerControlPresentation,
  type ComposerControlDensity,
  type ComposerControlPresentation,
} from "@/composer/agent-controls/layout";
import { ComposerControlLayoutProvider } from "@/composer/agent-controls/layout-context";
import { ComposerToolbarGlyph } from "@/composer/agent-controls/glyph";
import {
  ComposerControls,
  ControlTooltipHint,
  type ComposerControlItem,
} from "@/composer/agent-controls/composer-control";
import {
  useAgentControlItems,
  useEffortCycleShortcut,
  useModelPickerShortcut,
} from "@/composer/agent-controls/control-items";
import { AgentSettingsDrawer } from "@/composer/agent-controls/agent-settings-drawer";
import {
  CompactModelSheetShell,
  selectAvailableModelProviders,
  type CompactModelSheetRenderState,
} from "@/composer/agent-controls/model-sheet";
import type { AgentSheetControls } from "@/composer/agent-controls/sheet-home";
import { useComposerSheetBridge } from "@/composer/agent-controls/sheet-bridge";
import { draftComposerAgent } from "@/composer/draft/composer-agent";
import { agentComposer } from "@/composer/agent-composer";
import { composerModelFromHalves } from "@/composer/halves-model";
import { ComposerModelProvider } from "@/composer/model";
import { ComposerAgentProvider, useComposerInput } from "@/composer/session";
import { PluginComposerItems, usePluginComposerItemCount } from "@/plugins/composer-items";
import {
  PluginToolbarSlot,
  usePluginToolbarWidth,
} from "@/composer/agent-controls/plugin-toolbar-slot";
import {
  useAgentProfileEditor,
  useAgentProfilePicker,
  type AgentProfile,
  type AgentProfileApplyTarget,
  type AgentProfileEditorControls,
  type AgentProfilePicker,
  type AgentProfileSeed,
  type DraftAgentProfileControls,
  type MaterializedAgentProfile,
} from "@/agent-profiles";
import { buildSettingsHostSectionRoute } from "@/utils/host-routes";
import { useStagedRouterTarget } from "@/model-routers/use-staged-router-target";
import { routerPickAsModel } from "@/model-routers/entry-target";
import {
  useModelPickerRequest,
  useModelPickerRequestStore,
} from "@/composer/model-picker-request-store";
import { commitPickedModelAndRetry } from "@/agent-stream/switch-model-and-retry";
import {
  finishPortingActivity,
  startPortingActivity,
} from "@/composer/agent-controls/porting-activity";
import { navigateToAgent } from "@/utils/navigate-to-agent";

interface AgentControlOption {
  id: string;
  label: string;
}

const EMPTY_AGENT_PROVIDER_DEFINITIONS: AgentProviderDefinition[] = [];
const EMPTY_OPTIONS: ProviderOptions = {};

interface ControlledAgentControlsProps {
  /** The agent or draft these controls configure; open menus and sheets belong to it. */
  targetKey: string;
  agentId?: string;
  serverId?: string;
  isOpenUIChat?: boolean;
  isMaestroChat?: boolean;
  maestroScope?: "workspace" | "all";
  supportsMaestro?: boolean;
  provider: string;
  modelOptions?: AgentControlOption[];
  selectedModelId?: string;
  onSelectModel?: (modelId: string) => void;
  onSelectProviderAndModel?: (provider: string, modelId: string, serverId?: string | null) => void;
  thinkingOptions?: AgentControlOption[];
  selectedThinkingOptionId?: string;
  onSelectThinkingOption?: (thinkingOptionId: string) => void;
  disabled?: boolean;
  isModelLoading?: boolean;
  modelSelectorProviders?: ProviderSelectorProvider[];
  agentProfiles?: AgentProfilePicker | null;
  onApplyAgentProfile?: (profileId: string) => void;
  onEditAgentProfiles?: () => void;
  onCreateAgentProfile?: (seed: AgentProfileSeed) => Promise<AgentProfile | null> | void;
  onEditAgentProfile?: (profileId: string) => void;
  optionControls?: ComposerOptionControls;
  onDropdownClose?: () => void;
  onModelSelectorOpen?: () => void;
  onRetryModelProvider?: (provider: AgentProvider) => void;
  isRetryingModelProvider?: boolean;
  modeControl?: AgentModeControlValue | null;
  workflowModeControl?: WorkflowModeControlValue | null;
  multitaskTaskTarget?: MultitaskTaskTargetBinding | null;
  modelSelectorServerId?: string | null;
  isCompactLayout?: boolean;
  /** Router the chat is bound to (or staged), for the selector subtitle. */
  activeRouterId?: string | null;
  /** Called after the user picks (or clears) a router in the model selector. */
  onRouterPicked?: (routerId: string | null) => void;
  modelPickerOpenNonce?: number;
}

export interface DraftAgentControlsProps {
  providerDefinitions: AgentProviderDefinition[];
  selectedProvider: AgentProvider | null;
  modeOptions: AgentMode[];
  selectedMode: string;
  onSelectMode: (modeId: string) => void;
  selectedWorkflowMode: string;
  onSelectWorkflowMode: (workflowModeId: string) => void;
  models: AgentModelDefinition[];
  selectedModel: string;
  effectiveModelId: string;
  onSelectModel: (modelId: string) => void;
  isModelLoading: boolean;
  modelSelectorProviders: ProviderSelectorProvider[];
  isAllModelsLoading: boolean;
  /** `false` when the provider is unknown or not ready. */
  onSelectProviderAndModel: (
    provider: AgentProvider,
    modelId: string,
    serverId?: string | null,
  ) => boolean;
  thinkingOptions: NonNullable<AgentModelDefinition["thinkingOptions"]>;
  selectedThinkingOptionId: string;
  onSelectThinkingOption: (thinkingOptionId: string) => void;
  onApplyAgentProfile: DraftAgentProfileControls["applyProfile"];
  /** The controls the daemon described for the draft; absent until it answers. */
  optionControls?: ComposerOptionControls;
  /** What the draft will create with, edits included, whether or not the daemon has answered. */
  options: ProviderOptions;
  onSetOption: (key: string, value: unknown) => void;
  onDropdownClose?: () => void;
  onModelSelectorOpen?: () => void;
  onRetryModelProvider?: (provider: AgentProvider) => void;
  isRetryingModelProvider?: boolean;
  disabled?: boolean;
  modelSelectorServerId?: string | null;
  isCompactLayout?: boolean;
  activeRouterId?: string | null;
  onRouterPicked?: (routerId: string | null) => void;
  /** Draft id used to remember where Multitask tasks run before the chat exists. */
  multitaskTaskTargetKey?: string | null;
  /** OpenUI Chat hides the workflow-mode picker; code Agents keep it. */
  hideWorkflowMode?: boolean;
  /** Which composer a plugin's `useComposer()` reports. */
  context?: "draft" | "new-workspace";
  /** What plugins set on the agent this draft creates. */
  metadata: Record<string, JsonValue>;
  onSetMetadata: (patch: Record<string, JsonValue>) => void;
}

interface AgentControlsProps {
  showToolbar: boolean;
  agentId: string;
  serverId: string;
  onDropdownClose?: () => void;
  isCompactLayout?: boolean;
}

function AgentControlCommandCenterRegistration({
  sourceId,
  enabled,
  controls,
}: {
  sourceId: string;
  enabled: boolean;
  controls: AgentControlCommandCenterSource;
}) {
  const { isCommandCenterTarget } = useComposerKeyboardScope();
  useAgentControlCommandCenterActions({
    sourceId,
    enabled: enabled && isCommandCenterTarget,
    controls,
  });
  return null;
}

function findOptionLabel(
  options: AgentControlOption[] | undefined,
  selectedId: string | undefined,
  fallback: string,
) {
  if (!options || options.length === 0) {
    return fallback;
  }
  const selected = options.find((option) => option.id === selectedId);
  return selected?.label ?? fallback;
}

function toCommandCenterModes(modeControl: AgentModeControlValue | null) {
  if (!modeControl) return undefined;
  return {
    options: modeControl.modeOptions,
    selectedId: modeControl.selectedModeId,
    select: modeControl.onSelectMode,
  };
}

function getModeProviderDefinitions(modeControl: AgentModeControlValue | null) {
  return modeControl?.providerDefinitions ?? EMPTY_AGENT_PROVIDER_DEFINITIONS;
}

type ActiveSheet = "features" | null;

function resolveChatModeLabel(input: {
  agentId?: string;
  serverId?: string;
  isMaestroChat: boolean;
  isOpenUIChat: boolean;
  t: (key: string) => string;
}): string | null {
  if (!input.agentId || !input.serverId) return null;
  if (input.isMaestroChat) return input.t("composer.maestroControl.title");
  if (input.isOpenUIChat) return input.t("composer.chatModeToggle.chat");
  return input.t("composer.chatModeToggle.agent");
}

function resolveMaestroLabel(input: {
  supportsMaestro: boolean;
  agentId?: string;
  serverId?: string;
  isMaestroChat: boolean;
  maestroScope: "workspace" | "all";
  t: (key: string) => string;
}): string | null {
  if (!input.supportsMaestro || !input.agentId || !input.serverId) return null;
  if (!input.isMaestroChat) return input.t("composer.maestroControl.title");
  if (input.maestroScope === "all") return input.t("composer.maestroControl.all");
  return input.t("composer.maestroControl.workspace");
}

function resolveHasAnyControl({
  canSelectModel,
  thinkingOptions,
  controls,
  hasMode,
  hasWorkflowMode,
  pluginItemCount,
  hasChatMode,
}: {
  canSelectModel: boolean;
  thinkingOptions: AgentControlOption[] | undefined;
  controls: readonly AgentOptionControl[] | undefined;
  hasMode: boolean;
  hasWorkflowMode?: boolean;
  pluginItemCount: number;
  hasChatMode?: boolean;
}) {
  return (
    canSelectModel ||
    Boolean(thinkingOptions?.length) ||
    Boolean(controls?.length) ||
    hasMode ||
    Boolean(hasWorkflowMode) ||
    pluginItemCount > 0 ||
    Boolean(hasChatMode)
  );
}

function useModeControls(serverId: string, agentId: string, supportsWorkflowModes: boolean) {
  const workflowModeSource = useAppSettings().settings.workflowModeSource;
  const usesPaseoWorkflowModes = workflowModeSource === "paseo" && supportsWorkflowModes;
  const liveModeControl = useLiveAgentModeControl(serverId, agentId);
  const liveWorkflowModeControl = useLiveWorkflowModeControl(serverId, agentId);
  const isOpenUIChat = useSessionStore(
    (state) => state.sessions[serverId]?.agents?.get(agentId)?.labels?.["paseo.openui"] === "1",
  );
  const maestroLabels = useSessionStore(
    (state) => state.sessions[serverId]?.agents?.get(agentId)?.labels ?? null,
  );
  const isMaestroChat = maestroLabels?.["paseo.maestro"] === "1";
  const maestroScope: "workspace" | "all" =
    maestroLabels?.["paseo.maestro.scope"] === "all" ? "all" : "workspace";
  const supportsMaestro = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.maestro === true,
  );
  return {
    usesPaseoWorkflowModes,
    isOpenUIChat,
    isMaestroChat,
    maestroScope,
    supportsMaestro,
    modeControl: !usesPaseoWorkflowModes && !isOpenUIChat ? liveModeControl : null,
    workflowModeControl: usesPaseoWorkflowModes && !isOpenUIChat ? liveWorkflowModeControl : null,
  };
}

/**
 * The product hides the provider permission-mode picker and always runs chats
 * in Build while Paseo workflow modes are active. Providers that do not
 * advertise Build keep their default mode.
 */
function useForceAgentMode(serverId: string, agentId: string, enabled: boolean): void {
  const client = useSessionStore((state) => state.sessions[serverId]?.client ?? null);
  const agent = useSessionStore(
    useShallow((state) => {
      const current = state.sessions[serverId]?.agents?.get(agentId);
      if (!current) return null;
      return {
        currentModeId: current.currentModeId,
        forcedModeId: resolveForcedLiveModeId(current.availableModes, current.currentModeId),
      };
    }),
  );

  useEffect(() => {
    if (!enabled || !client || !agent?.forcedModeId) {
      return;
    }
    if (agent.currentModeId === agent.forcedModeId) {
      return;
    }
    void client.setAgentMode(agentId, agent.forcedModeId).catch((error: unknown) => {
      console.warn("[AgentControls] force permission mode failed", error);
    });
  }, [agent, agentId, client, enabled]);
}

/**
 * The product runs every chat in the Agent workflow mode and hides the mode
 * picker, so an agent carried over from Plan/Ask/Debug snaps back to Agent.
 */
function useForceWorkflowAgentMode(serverId: string, agentId: string, enabled: boolean): void {
  const client = useSessionStore((state) => state.sessions[serverId]?.client ?? null);
  const workflowModeId = useSessionStore(
    (state) => state.sessions[serverId]?.agents?.get(agentId)?.workflowModeId ?? null,
  );

  useEffect(() => {
    if (!enabled || !client || workflowModeId === "agent") {
      return;
    }
    void client.setAgentWorkflowMode(agentId, "agent").catch((error: unknown) => {
      console.warn("[AgentControls] force workflow agent mode failed", error);
    });
  }, [agentId, client, enabled, workflowModeId]);
}

function toThinkingControlOptions(options: AgentControlOption[] | undefined): AgentControlOption[] {
  return (options ?? []).map((option) => ({
    id: option.id,
    label: formatThinkingOptionLabel(option),
  }));
}

/**
 * The picker's edit shortcut. Agent profiles are host config, so it lands on the
 * host settings section that owns the list.
 */
function useEditAgentProfilesNavigation(
  serverId: string | null,
  isSupported: boolean,
): (() => void) | undefined {
  const handleEdit = useCallback(() => {
    if (!serverId) return;
    router.push(buildSettingsHostSectionRoute(serverId, "agent-profiles"));
  }, [serverId]);
  return serverId && isSupported ? handleEdit : undefined;
}

function resolveAgentProfileEditorActions(
  isSupported: boolean,
  editor: AgentProfileEditorControls,
): {
  create?: (seed: AgentProfileSeed) => Promise<AgentProfile | null>;
  edit?: (profileId: string) => void;
} {
  if (!isSupported) {
    return {};
  }
  return {
    create: editor.quickCreateFromModel,
    edit: editor.openEdit,
  };
}

function buildFallbackModelSelectorProviders(
  provider: string,
  modelOptions: AgentControlOption[] | undefined,
): ProviderSelectorProvider[] {
  if (!modelOptions || modelOptions.length === 0) {
    return [];
  }
  return [
    {
      id: provider,
      label: provider,
      modelSelection: {
        kind: "models",
        rows: modelOptions.map((option) => ({
          favoriteKey: `${provider}:${option.id}`,
          provider,
          providerLabel: provider,
          modelId: option.id,
          modelLabel: option.label,
          priceTier: resolveModelPriceTier({ id: option.id, label: option.label }),
        })),
      },
    },
  ];
}

function pickSheetModel({
  nextProviderId,
  modelId,
  onSelectProviderAndModel,
  onSelectModel,
  serverId,
}: {
  nextProviderId: string;
  modelId: string;
  onSelectProviderAndModel?: (provider: string, modelId: string, serverId?: string | null) => void;
  onSelectModel?: (modelId: string) => void;
  serverId?: string | null;
}) {
  if (onSelectProviderAndModel) {
    onSelectProviderAndModel(nextProviderId, modelId, serverId);
    return;
  }
  onSelectModel?.(modelId);
}

function pickDesktopModel({
  nextProviderId,
  modelId,
  currentProvider,
  onSelectModel,
  onSelectProviderAndModel,
  serverId,
}: {
  nextProviderId: string;
  modelId: string;
  currentProvider: string;
  onSelectModel?: (modelId: string) => void;
  onSelectProviderAndModel?: (provider: string, modelId: string, serverId?: string | null) => void;
  serverId?: string | null;
}) {
  if (onSelectProviderAndModel) {
    onSelectProviderAndModel(nextProviderId, modelId, serverId);
    return;
  }
  if (nextProviderId === currentProvider) {
    onSelectModel?.(modelId);
  }
}

type AgentControlsSlice = {
  provider: string;
  cwd: string | null;
  runtimeModelId: string | null;
  model: string | null | undefined;
  modelRouterId: string | null | undefined;
  options: ProviderOptions | undefined;
  controls: AgentOptionControl[] | undefined;
  runtimeThinkingOptionId: string | null;
  thinkingOptionId: string | null | undefined;
} | null;

function selectAgentControlsSlice(
  state: ReturnType<typeof useSessionStore.getState>,
  serverId: string,
  agentId: string,
): AgentControlsSlice {
  const currentAgent = state.sessions[serverId]?.agents?.get(agentId) ?? null;
  if (!currentAgent) {
    return null;
  }
  return {
    provider: currentAgent.provider,
    cwd: currentAgent.cwd,
    runtimeModelId: currentAgent.runtimeInfo?.model ?? null,
    model: currentAgent.model,
    modelRouterId: currentAgent.modelRouterId ?? null,
    options: currentAgent.options,
    controls: currentAgent.controls,
    runtimeThinkingOptionId: currentAgent.runtimeInfo?.thinkingOptionId ?? null,
    thinkingOptionId: currentAgent.thinkingOptionId,
  };
}

function selectableModelsForEntry(
  entry: ReturnType<typeof resolveProviderSnapshotEntry>,
  config: { providers?: Parameters<typeof disabledModelIdsByProviderFromConfig>[0] } | null,
): {
  disabledModelIdsByProvider: DisabledModelIdsByProvider;
  models: AgentModelDefinition[] | null;
} {
  const disabledModelIdsByProvider = disabledModelIdsByProviderFromConfig(config?.providers);
  return {
    disabledModelIdsByProvider,
    models: omitDisabledModels(
      filterSelectableModels(entry?.models ?? null),
      entry ? disabledModelIdsByProvider[entry.provider] : undefined,
    ),
  };
}

/** Providers exposed by every other connected host, for cross-host porting. */
async function loadCrossHostProviders(input: {
  hosts: Array<{ serverId?: string | null }>;
  serverId: string;
  cwd: string | null | undefined;
}): Promise<ProviderSelectorProvider[]> {
  const otherHosts = input.hosts.filter(
    (host) => host.serverId && host.serverId !== input.serverId,
  );
  const results = await Promise.all(
    otherHosts.map(async (host) => {
      const hostClient = getHostRuntimeStore().getClient(host.serverId ?? "");
      if (!hostClient) return [] as ProviderSelectorProvider[];
      try {
        const [snapshot, configResult] = await Promise.all([
          hostClient.getProvidersSnapshot({ cwd: input.cwd ?? undefined }),
          hostClient.getDaemonConfig().catch(() => null),
        ]);
        return buildSelectableProviderSelectorProviders(snapshot.entries, {
          selectedProvider: null,
          serverId: host.serverId ?? null,
          disabledModelIdsByProvider: disabledModelIdsByProviderFromConfig(
            configResult?.config.providers,
          ),
        });
      } catch {
        return [] as ProviderSelectorProvider[];
      }
    }),
  );
  return results.flat();
}

function buildModelSelectorProviders(input: {
  snapshotEntries: ReturnType<typeof useProvidersSnapshot>["entries"];
  snapshotSelectedEntry: ProviderSnapshotEntry | null;
  serverId: string;
  providerDefinitions: AgentProviderDefinition[];
  modelsByProvider: Map<string, AgentModelDefinition[]>;
  supportsProviderSwitching: boolean;
  supportsSnapshotTransfer: boolean;
  crossHostProviders: ProviderSelectorProvider[];
  disabledModelIdsByProvider?: DisabledModelIdsByProvider;
  selectedProvider: string;
}): ProviderSelectorProvider[] {
  let base: ProviderSelectorProvider[];
  if (
    input.supportsProviderSwitching &&
    input.snapshotEntries &&
    input.snapshotEntries.length > 0
  ) {
    const selectable = buildSelectableProviderSelectorProviders(input.snapshotEntries, {
      selectedProvider: input.selectedProvider,
      serverId: input.serverId,
      disabledModelIdsByProvider: input.disabledModelIdsByProvider,
    });
    base = selectable.length > 0 ? selectable : [];
  } else if (input.snapshotEntries) {
    base = buildSelectableProviderSelectorProviders(input.snapshotEntries, {
      selectedProvider: null,
      serverId: input.serverId,
      disabledModelIdsByProvider: input.disabledModelIdsByProvider,
    });
  } else if (input.snapshotSelectedEntry) {
    base = [buildSelectorProvider(input.snapshotSelectedEntry)];
  } else {
    base = buildProviderSelectorProviders({
      providerDefinitions: input.providerDefinitions,
      modelsByProvider: input.modelsByProvider,
      serverId: input.serverId,
      disabledModelIdsByProvider: input.disabledModelIdsByProvider,
    });
  }
  if (input.supportsSnapshotTransfer && input.crossHostProviders.length > 0) {
    return [...base, ...input.crossHostProviders];
  }
  return base;
}

function resolveSnapshotModeIds(
  entry: ReturnType<typeof resolveProviderSnapshotEntry>,
): string[] | null {
  if (entry?.status !== "ready" || !entry.modes) {
    return null;
  }
  return entry.modes.map((mode) => mode.id);
}

function buildAgentProviderDefinitions(
  agentProvider: string | undefined,
  snapshotEntries: ReturnType<typeof useProvidersSnapshot>["entries"],
): AgentProviderDefinition[] {
  const definition = agentProvider
    ? resolveProviderDefinition(agentProvider, snapshotEntries)
    : undefined;
  return definition ? [definition] : [];
}

function buildAgentProviderModels(
  agentProvider: string | undefined,
  models: AgentModelDefinition[] | null,
): Map<string, AgentModelDefinition[]> {
  const map = new Map<string, AgentModelDefinition[]>();
  if (agentProvider && models) {
    map.set(agentProvider, models);
  }
  return map;
}

function densityFolds(density: ComposerControlDensity): boolean {
  return resolveComposerControlPresentation(density).foldControls;
}

function resolveEffectiveControlDensity(input: {
  density: ComposerControlDensity;
  isCompact: boolean;
}): ComposerControlDensity {
  if (input.isCompact && !densityFolds(input.density)) {
    return "compact";
  }
  return input.density;
}

function resolveControlsCompactMode(input: {
  viewportWidth: number;
  isCompactLayout: boolean | undefined;
  isCompactFormFactor: boolean;
}): boolean {
  // A viewport narrower than COMPACT_CONTENT_WIDTH (500pt) guarantees the composer is compact
  // synchronously on Frame 1 before `useContainerWidthBelow`'s `onLayout` fires, while 500..599pt
  // windows keep their container-measured non-folded density.
  if (input.viewportWidth < COMPACT_CONTENT_WIDTH) {
    return true;
  }
  return input.isCompactLayout ?? input.isCompactFormFactor;
}

function useAgentThinkingControl({
  thinkingOptions,
  selectedThinkingOptionId,
  onSelectThinkingOption,
}: {
  thinkingOptions: AgentControlOption[] | undefined;
  selectedThinkingOptionId: string | undefined;
  onSelectThinkingOption: ((thinkingOptionId: string) => void) | undefined;
}): AgentThinkingControl | null {
  const { t } = useTranslation();
  const formattedThinkingOptions = useMemo(
    () => toThinkingControlOptions(thinkingOptions),
    [thinkingOptions],
  );
  const displayThinking = findOptionLabel(
    formattedThinkingOptions,
    selectedThinkingOptionId,
    formattedThinkingOptions[0]?.label ?? t("agentControls.thinking.unknown"),
  );
  return useMemo<AgentThinkingControl | null>(
    () =>
      onSelectThinkingOption && formattedThinkingOptions.length > 0
        ? {
            options: formattedThinkingOptions,
            selectedId: selectedThinkingOptionId,
            onSelect: onSelectThinkingOption,
            displayLabel: displayThinking,
          }
        : null,
    [displayThinking, formattedThinkingOptions, onSelectThinkingOption, selectedThinkingOptionId],
  );
}

interface AgentThinkingControl {
  options: AgentControlOption[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  displayLabel: string;
}

interface AgentSettingsSheetDrawerProps {
  targetKey: string;
  sheet: CompactModelSheetRenderState;
  providers: ProviderSelectorProvider[];
  selectedProvider: string;
  selectedModel: string;
  selectedModelLabel: string;
  canSwitchProvider: boolean;
  serverId: string | null;
  disabled: boolean;
  thinking: AgentThinkingControl | null;
  optionControls: ComposerOptionControls | undefined;
  modeControl: AgentModeControlValue | null;
  presentation: ComposerControlPresentation;
  profiles: AgentProfilePicker | null;
  onSelectModel: ((modelId: string) => void) | undefined;
  onSelectProviderAndModel: ((provider: string, modelId: string) => void) | undefined;
  onApplyProfile?: (profileId: string) => void;
  onEditProfiles?: () => void;
  onCreateProfile?: (seed: AgentProfileSeed) => Promise<AgentProfile | null> | void;
  onEditProfile?: (profileId: string) => void;
  onRetryProvider?: (provider: AgentProvider) => void;
  isRetryingProvider: boolean;
  onRouterPicked?: (routerId: string | null) => void;
  activeRouterId?: string | null;
  workflowModeControl?: WorkflowModeControlValue | null;
  multitaskTaskTarget?: MultitaskTaskTargetBinding | null;
  chatModeAgentId?: string;
  chatModeServerId?: string;
  chatModeIsOpenUIChat?: boolean;
  chatModeIsMaestro?: boolean;
  chatModeMaestroScope?: "workspace" | "all";
  supportsMaestro?: boolean;
}

/**
 * Shared lazy sheet drawer body used by both live compact controls and controlled/draft compact
 * controls. Mounts only while the sheet is open or dismissing so bridge, sheet items, and plugin
 * controls stay out of the closed render path.
 */
function AgentSettingsSheetDrawer({
  targetKey,
  sheet,
  providers,
  selectedProvider,
  selectedModel,
  selectedModelLabel,
  canSwitchProvider,
  serverId,
  disabled,
  thinking,
  optionControls,
  modeControl,
  presentation,
  profiles,
  onSelectModel,
  onSelectProviderAndModel,
  onApplyProfile,
  onEditProfiles,
  onCreateProfile,
  onEditProfile,
  onRetryProvider,
  isRetryingProvider,
  onRouterPicked,
  activeRouterId,
  workflowModeControl,
  multitaskTaskTarget,
  chatModeAgentId,
  chatModeServerId,
  chatModeIsOpenUIChat,
  chatModeIsMaestro = false,
  chatModeMaestroScope = "workspace",
  supportsMaestro = false,
}: AgentSettingsSheetDrawerProps) {
  const sheetBridge = useComposerSheetBridge();
  const items = useAgentControlItems({
    surface: "sheet",
    presentation,
    thinking,
    optionControls,
  });
  const sheetControls = useMemo<AgentSheetControls>(
    () => ({
      thinkingItems: items.thinking,
      featureItems: items.features,
      modeControl,
    }),
    [items.features, items.thinking, modeControl],
  );
  const pluginItems = useMemo(
    () => (
      <>
        {workflowModeControl ? (
          <WorkflowModeControl {...workflowModeControl} surface="sheet" />
        ) : null}
        {multitaskTaskTarget ? (
          <MultitaskTaskTargetControl {...multitaskTaskTarget} surface="sheet" />
        ) : null}
        <PluginComposerItems serverId={serverId} surface="sheet" />
        {chatModeAgentId && chatModeServerId ? (
          <>
            <ChatModeToggle
              agentId={chatModeAgentId}
              serverId={chatModeServerId}
              isOpenUIChat={Boolean(chatModeIsOpenUIChat)}
              isMaestro={chatModeIsMaestro}
              surface="sheet"
            />
            {supportsMaestro && chatModeIsMaestro ? (
              <MaestroModeControl
                agentId={chatModeAgentId}
                serverId={chatModeServerId}
                isMaestro={chatModeIsMaestro}
                scope={chatModeMaestroScope}
                surface="sheet"
              />
            ) : null}
          </>
        ) : null}
      </>
    ),
    [
      chatModeAgentId,
      chatModeIsMaestro,
      chatModeIsOpenUIChat,
      chatModeMaestroScope,
      chatModeServerId,
      multitaskTaskTarget,
      serverId,
      supportsMaestro,
      workflowModeControl,
    ],
  );
  const availableProviders = useMemo(
    () => selectAvailableModelProviders(providers, selectedProvider, canSwitchProvider),
    [canSwitchProvider, providers, selectedProvider],
  );
  const handleSheetModelSelect = useCallback(
    (nextProviderId: string, modelId: string, nextServerId?: string | null) => {
      pickSheetModel({
        nextProviderId,
        modelId,
        onSelectProviderAndModel: canSwitchProvider ? onSelectProviderAndModel : undefined,
        onSelectModel,
        serverId: nextServerId,
      });
    },
    [canSwitchProvider, onSelectModel, onSelectProviderAndModel],
  );

  return (
    <AgentSettingsDrawer
      key={targetKey}
      visible={sheet.visible}
      onClose={sheet.onClose}
      onDismiss={sheet.onDismiss}
      toggleActionId={sheet.toggleActionId}
      contextBridge={sheetBridge}
      providers={availableProviders}
      selectedProvider={selectedProvider}
      selectedModel={selectedModel}
      selectedModelLabel={selectedModelLabel}
      canSwitchProvider={canSwitchProvider}
      serverId={serverId}
      disabled={disabled}
      controls={sheetControls}
      pluginItems={pluginItems}
      profiles={profiles}
      onSelect={handleSheetModelSelect}
      onApplyProfile={onApplyProfile}
      onEditProfiles={onEditProfiles}
      onCreateProfile={onCreateProfile}
      onEditProfile={onEditProfile}
      onRetryProvider={onRetryProvider}
      isRetryingProvider={isRetryingProvider}
      onRouterPicked={onRouterPicked}
      activeRouterId={activeRouterId}
    />
  );
}

function ControlledAgentControlsToolbar({
  layoutContextValue,
  handleLayout,
  foldControls,
  desktop,
  sheet,
  isCompact,
  pluginServerId,
  pluginItemsWidth,
  pluginFits,
  onPluginItemsLayout,
  agentId,
  serverId,
  isOpenUIChat,
  isMaestroChat,
  supportsMaestro,
  maestroScope,
}: {
  layoutContextValue: {
    glyphs: ToolbarGlyphs;
    presentation: ComposerControlPresentation;
  };
  handleLayout: (event: LayoutChangeEvent) => void;
  foldControls: boolean;
  desktop: DesktopAgentControlsContentProps;
  sheet: SheetAgentControlsContentProps;
  isCompact: boolean;
  pluginServerId: string | null;
  pluginItemsWidth: number;
  pluginFits: boolean;
  onPluginItemsLayout: ReturnType<typeof usePluginToolbarWidth>["onLayout"];
  agentId?: string;
  serverId?: string;
  isOpenUIChat: boolean;
  isMaestroChat: boolean;
  supportsMaestro: boolean;
  maestroScope: "workspace" | "all";
}) {
  return (
    <ComposerControlLayoutProvider value={layoutContextValue}>
      <View
        style={styles.container}
        onLayout={handleLayout}
        testID="agent-controls-toolbar"
        dataSet={agentControlsToolbarDataSet}
      >
        {!foldControls ? (
          <DesktopAgentControlsContent {...desktop} />
        ) : (
          <SheetAgentControlsContent {...sheet} />
        )}
        {!isCompact ? (
          <PluginToolbarSlot
            serverId={pluginServerId}
            width={pluginItemsWidth}
            fits={pluginFits}
            onLayout={onPluginItemsLayout}
          />
        ) : null}
        {!isCompact && agentId && serverId ? (
          <View style={styles.modeControlsRow}>
            <ChatModeToggle
              agentId={agentId}
              serverId={serverId}
              isOpenUIChat={isOpenUIChat}
              isMaestro={isMaestroChat}
            />
            {supportsMaestro && isMaestroChat ? (
              <MaestroModeControl
                agentId={agentId}
                serverId={serverId}
                isMaestro={isMaestroChat}
                scope={maestroScope}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </ComposerControlLayoutProvider>
  );
}

function ControlledAgentControls({
  targetKey,
  agentId,
  serverId,
  isOpenUIChat,
  isMaestroChat = false,
  maestroScope = "workspace",
  supportsMaestro = false,
  provider,
  modelOptions,
  selectedModelId,
  onSelectModel,
  onSelectProviderAndModel,
  thinkingOptions,
  selectedThinkingOptionId,
  onSelectThinkingOption,
  disabled = false,
  isModelLoading = false,
  modelSelectorProviders,
  agentProfiles = null,
  onApplyAgentProfile,
  onEditAgentProfiles,
  onCreateAgentProfile,
  onEditAgentProfile,
  optionControls,
  onDropdownClose,
  onModelSelectorOpen,
  onRetryModelProvider,
  isRetryingModelProvider = false,
  modeControl,
  workflowModeControl,
  multitaskTaskTarget,
  modelSelectorServerId = null,
  isCompactLayout,
  onRouterPicked,
  activeRouterId,
  modelPickerOpenNonce,
}: ControlledAgentControlsProps) {
  const { t } = useTranslation();
  const isCompactFormFactor = useIsCompactFormFactor();
  const { width: viewportWidth } = useViewportSnapshot();
  const isCompact = resolveControlsCompactMode({
    viewportWidth,
    isCompactLayout,
    isCompactFormFactor,
  });
  // Control sizes follow the window layout, as the toolbar's stylesheet does. A narrow pane in a
  // wide window (`isCompactLayout`) changes which labels show, never how large a control is.
  const toolbarSizing = controlSizingForLayout(isCompactFormFactor);
  const toolbarGeometry = useMemo(() => composerToolbarGeometry(toolbarSizing), [toolbarSizing]);
  const { fontScale } = useWindowDimensions();
  const [activeSheet, setActiveSheet] = useKeyedState<ActiveSheet>(targetKey, null);
  const [openSelector, setOpenSelector] = useKeyedState<string | null>(targetKey, null);
  useAgentModeCycleShortcut(modeControl);
  // A compact composer always folds its controls into the model sheet; the width budget only
  // decides whether the model keeps its label.
  const minimumDensity: ComposerControlDensity = isCompact ? "compact" : "full";
  const initialDensity = minimumDensity;
  const [density, setDensity] = useState<ComposerControlDensity>(initialDensity);
  const densityRef = useRef<ComposerControlDensity>(initialDensity);
  const availableWidthRef = useRef(0);

  const canSelectModel = Boolean(onSelectModel);
  const canSelectThinking = Boolean(
    onSelectThinkingOption && thinkingOptions && thinkingOptions.length > 0,
  );
  const pluginItemCount = usePluginComposerItemCount(modelSelectorServerId);
  const { width: pluginItemsWidth, onLayout: handlePluginItemsLayout } = usePluginToolbarWidth();

  const hasAnyControl = resolveHasAnyControl({
    canSelectModel,
    thinkingOptions,
    controls: optionControls?.controls,
    hasMode: modeControl !== null && modeControl !== undefined,
    hasWorkflowMode: workflowModeControl !== null && workflowModeControl !== undefined,
    pluginItemCount,
    hasChatMode: Boolean(agentId && serverId),
  });
  const featureControls = useMemo(
    () =>
      (optionControls?.controls ?? []).map((control) => {
        if (control.type === "toggle") return { type: "toggle" as const };
        if (control.desktopTrigger === "icon") return { type: "select" as const, label: null };
        const selected = readSelectOption(control, optionControls?.options ?? {});
        const choice = control.choices.find((candidate) => candidate.value === selected);
        return {
          type: "select" as const,
          label: choice?.label ?? control.label,
        };
      }),
    [optionControls],
  );
  const chatModeLabel = resolveChatModeLabel({
    agentId,
    serverId,
    isMaestroChat,
    isOpenUIChat: Boolean(isOpenUIChat),
    t,
  });
  const maestroLabel = resolveMaestroLabel({
    supportsMaestro,
    agentId,
    serverId,
    isMaestroChat,
    maestroScope,
    t,
  });
  const controlPresence = useMemo(
    () => ({
      hasModel: canSelectModel,
      hasThinking: canSelectThinking,
      hasMode: modeControl !== null && modeControl !== undefined,
      features: featureControls,
      pluginItemsWidth,
      fontScale,
      chatModeLabel,
      maestroLabel,
    }),
    [
      canSelectModel,
      canSelectThinking,
      chatModeLabel,
      featureControls,
      fontScale,
      maestroLabel,
      modeControl,
      pluginItemsWidth,
    ],
  );
  // When a mounted composer enters compact mode across a viewport resize, fold synchronously on
  // the same render so the desktop model selector never flashes or intercepts a click/shortcut
  // before `updateDensityForWidth` commits.
  const effectiveDensity = resolveEffectiveControlDensity({ density, isCompact });
  const presentation = useMemo(
    () => resolveComposerControlPresentation(effectiveDensity),
    [effectiveDensity],
  );
  const layoutContextValue = useMemo(
    () => ({
      glyphs: toolbarGeometry.glyphs,
      presentation,
    }),
    [presentation, toolbarGeometry],
  );

  const updateDensityForWidth = useCallback(
    (availableWidth: number) => {
      const nextDensity = resolveComposerControlDensity({
        availableWidth,
        currentDensity: densityRef.current,
        controls: controlPresence,
        geometry: toolbarGeometry,
        minimumDensity,
      });
      if (nextDensity === densityRef.current) return;
      // Folding swaps the toolbar controls for the model sheet and back, so whatever menu or
      // sheet was open belonged to controls that are gone.
      if (densityFolds(nextDensity) !== densityFolds(densityRef.current)) {
        setOpenSelector(null);
        setActiveSheet(null);
      }
      densityRef.current = nextDensity;
      setDensity(nextDensity);
    },
    [controlPresence, minimumDensity, setActiveSheet, setOpenSelector, toolbarGeometry],
  );

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const availableWidth = readMeasuredWidth(event);
      if (availableWidth === null) return;
      availableWidthRef.current = availableWidth;
      updateDensityForWidth(availableWidth);
    },
    [updateDensityForWidth],
  );

  useEffect(() => {
    if (availableWidthRef.current > 0) {
      updateDensityForWidth(availableWidthRef.current);
    }
  }, [updateDensityForWidth]);

  const fallbackModelSelectorProviders = useMemo(
    () => buildFallbackModelSelectorProviders(provider, modelOptions),
    [modelOptions, provider],
  );
  const effectiveModelSelectorProviders = modelSelectorProviders ?? fallbackModelSelectorProviders;

  const thinking = useAgentThinkingControl({
    thinkingOptions,
    selectedThinkingOptionId,
    onSelectThinkingOption,
  });
  const effortKeys = useEffortCycleShortcut(thinking, disabled);
  const items = useAgentControlItems({
    surface: presentation.foldControls ? "sheet" : "toolbar",
    presentation,
    thinking,
    optionControls,
  });

  const handleToolbarOpenChange = useCallback(
    (id: string | null) => {
      setOpenSelector(id);
      if (id === null) onDropdownClose?.();
    },
    [onDropdownClose, setOpenSelector],
  );

  const handleDesktopModelSelect = useCallback(
    (nextProviderId: string, modelId: string, nextServerId?: string | null) => {
      pickDesktopModel({
        nextProviderId,
        modelId,
        currentProvider: provider,
        onSelectModel,
        onSelectProviderAndModel,
        serverId: nextServerId,
      });
    },
    [onSelectModel, onSelectProviderAndModel, provider],
  );

  const handleOpenSheet = useCallback(
    (sheet: Exclude<ActiveSheet, null>) => {
      Keyboard.dismiss();
      setActiveSheet(sheet);
    },
    [setActiveSheet],
  );

  const handleCloseSheet = useCallback(() => {
    setActiveSheet(null);
    if (!presentation.foldControls) onDropdownClose?.();
  }, [onDropdownClose, presentation.foldControls, setActiveSheet]);

  const modelPickerNonce = modelPickerOpenNonce ?? 0;
  const desktopProps = useMemo(
    () => ({
      targetKey,
      provider,
      selectedModelId,
      thinkingItems: items.thinking,
      effortKeys,
      featureItems: items.features,
      onApplyAgentProfile,
      onEditAgentProfiles,
      onCreateAgentProfile,
      onEditAgentProfile,
      onDropdownClose,
      onModelSelectorOpen,
      onRetryModelProvider,
      isRetryingModelProvider,
      agentProfiles,
      disabled,
      isModelLoading,
      canSelectModel,
      modelSelectorProviders: effectiveModelSelectorProviders,
      openSelector,
      handleDesktopModelSelect,
      handleToolbarOpenChange,
      handleSheetOpenChange: setOpenSelector,
      modeControl,
      workflowModeControl,
      multitaskTaskTarget,
      presentation,
      hasPluginItems: pluginItemsWidth > 0,
      glyphs: layoutContextValue.glyphs,
      activeSheet,
      handleOpenSheet,
      handleCloseSheet,
      modelSelectorServerId,
      onRouterPicked,
      activeRouterId,
      modelPickerOpenNonce: modelPickerNonce,
    }),
    [
      activeRouterId,
      activeSheet,
      agentProfiles,
      canSelectModel,
      disabled,
      effortKeys,
      effectiveModelSelectorProviders,
      handleCloseSheet,
      handleDesktopModelSelect,
      handleOpenSheet,
      handleToolbarOpenChange,
      isModelLoading,
      isRetryingModelProvider,
      items.features,
      items.thinking,
      layoutContextValue.glyphs,
      modeControl,
      modelPickerNonce,
      modelSelectorServerId,
      multitaskTaskTarget,
      onApplyAgentProfile,
      onCreateAgentProfile,
      onDropdownClose,
      onEditAgentProfile,
      onEditAgentProfiles,
      onModelSelectorOpen,
      onRetryModelProvider,
      onRouterPicked,
      openSelector,
      pluginItemsWidth,
      presentation,
      provider,
      selectedModelId,
      setOpenSelector,
      targetKey,
      workflowModeControl,
    ],
  );
  const sheetProps = useMemo(
    () => ({
      targetKey,
      provider,
      selectedModelId,
      thinking,
      optionControls,
      presentation,
      effortKeys,
      onSelectModel,
      onSelectProviderAndModel,
      onApplyAgentProfile,
      onEditAgentProfiles,
      onCreateAgentProfile,
      onEditAgentProfile,
      onDropdownClose,
      onModelSelectorOpen,
      onRetryModelProvider,
      isRetryingModelProvider,
      agentProfiles,
      disabled,
      isModelLoading,
      canSelectModel,
      modelSelectorProviders: effectiveModelSelectorProviders,
      modeControl: modeControl ?? null,
      workflowModeControl,
      multitaskTaskTarget,
      glyphs: layoutContextValue.glyphs,
      showLabels: presentation.showModelLabel,
      modelSelectorServerId,
      canSwitchProvider: Boolean(onSelectProviderAndModel),
      onRouterPicked,
      activeRouterId,
      modelPickerOpenNonce: modelPickerNonce,
      chatModeAgentId: agentId,
      chatModeServerId: serverId,
      chatModeIsOpenUIChat: Boolean(isOpenUIChat),
      chatModeIsMaestro: Boolean(isMaestroChat),
      chatModeMaestroScope: maestroScope,
      supportsMaestro,
    }),
    [
      activeRouterId,
      agentId,
      agentProfiles,
      canSelectModel,
      disabled,
      effortKeys,
      effectiveModelSelectorProviders,
      isMaestroChat,
      isModelLoading,
      isOpenUIChat,
      isRetryingModelProvider,
      layoutContextValue.glyphs,
      maestroScope,
      modeControl,
      modelPickerNonce,
      modelSelectorServerId,
      multitaskTaskTarget,
      onApplyAgentProfile,
      onCreateAgentProfile,
      onDropdownClose,
      onEditAgentProfile,
      onEditAgentProfiles,
      onModelSelectorOpen,
      onRetryModelProvider,
      onRouterPicked,
      onSelectModel,
      onSelectProviderAndModel,
      optionControls,
      presentation,
      provider,
      selectedModelId,
      serverId,
      supportsMaestro,
      targetKey,
      thinking,
      workflowModeControl,
    ],
  );

  if (!hasAnyControl) {
    return null;
  }

  return (
    <ControlledAgentControlsToolbar
      layoutContextValue={layoutContextValue}
      handleLayout={handleLayout}
      foldControls={presentation.foldControls}
      desktop={desktopProps}
      sheet={sheetProps}
      isCompact={isCompact}
      pluginServerId={modelSelectorServerId}
      pluginItemsWidth={pluginItemsWidth}
      pluginFits={!presentation.aggregateFeatures}
      onPluginItemsLayout={handlePluginItemsLayout}
      agentId={agentId}
      serverId={serverId}
      isOpenUIChat={Boolean(isOpenUIChat)}
      isMaestroChat={isMaestroChat}
      supportsMaestro={supportsMaestro}
      maestroScope={maestroScope}
    />
  );
}

interface AgentControlsContentProps {
  targetKey: string;
  provider: string;
  selectedModelId?: string;
  thinkingItems: ComposerControlItem[];
  effortKeys: ReturnType<typeof useShortcutKeys>;
  featureItems: ComposerControlItem[];
  onApplyAgentProfile?: (profileId: string) => void;
  onEditAgentProfiles?: () => void;
  onCreateAgentProfile?: (seed: AgentProfileSeed) => Promise<AgentProfile | null> | void;
  onEditAgentProfile?: (profileId: string) => void;
  onDropdownClose?: () => void;
  onModelSelectorOpen?: () => void;
  onRetryModelProvider?: (provider: AgentProvider) => void;
  isRetryingModelProvider: boolean;
  agentProfiles: AgentProfilePicker | null;
  disabled: boolean;
  isModelLoading: boolean;
  canSelectModel: boolean;
  modelSelectorProviders: ProviderSelectorProvider[];
  modeControl?: AgentModeControlValue | null;
  workflowModeControl?: WorkflowModeControlValue | null;
  multitaskTaskTarget?: MultitaskTaskTargetBinding | null;
  glyphs: ToolbarGlyphs;
  modelSelectorServerId: string | null;
  onRouterPicked?: (routerId: string | null) => void;
  activeRouterId?: string | null;
  modelPickerOpenNonce?: number;
  chatModeAgentId?: string;
  chatModeServerId?: string;
  chatModeIsOpenUIChat?: boolean;
  chatModeIsMaestro?: boolean;
  chatModeMaestroScope?: "workspace" | "all";
  supportsMaestro?: boolean;
}

interface DesktopAgentControlsContentProps extends AgentControlsContentProps {
  openSelector: string | null;
  handleSheetOpenChange: (id: string | null) => void;
  handleDesktopModelSelect: (providerId: string, modelId: string) => void;
  handleToolbarOpenChange: (id: string | null) => void;
  presentation: ComposerControlPresentation;
  hasPluginItems: boolean;
  activeSheet: ActiveSheet;
  handleOpenSheet: (sheet: Exclude<ActiveSheet, null>) => void;
  handleCloseSheet: () => void;
}

function DesktopAgentControlsContent(props: DesktopAgentControlsContentProps) {
  const sheetBridge = useComposerSheetBridge();
  const { theme } = useUnistyles();
  const { t } = useTranslation();
  const {
    targetKey,
    provider,
    selectedModelId,
    thinkingItems,
    effortKeys,
    featureItems,
    onApplyAgentProfile,
    onEditAgentProfiles,
    onCreateAgentProfile,
    onEditAgentProfile,
    onDropdownClose,
    onModelSelectorOpen,
    onRetryModelProvider,
    isRetryingModelProvider,
    agentProfiles,
    disabled,
    isModelLoading,
    canSelectModel,
    modelSelectorProviders,
    openSelector,
    handleDesktopModelSelect,
    handleToolbarOpenChange,
    handleSheetOpenChange,
    modeControl,
    workflowModeControl,
    multitaskTaskTarget,
    onRouterPicked,
    activeRouterId,
    modelPickerOpenNonce,
    presentation,
    hasPluginItems,
    glyphs,
    activeSheet,
    handleOpenSheet,
    handleCloseSheet,
    modelSelectorServerId,
  } = props;
  const { action: toggleAction, keys: modelKeys } = useModelPickerShortcut(disabled);
  const modelTooltipLabel = t(getAgentControlHintKey("model"));
  const modelToolbar = useMemo(
    () => ({
      glyph: glyphs.label,
      showCaret: presentation.showCarets,
      tooltip: <ControlTooltipHint label={modelTooltipLabel} shortcutKeys={modelKeys} />,
    }),
    [glyphs.label, presentation.showCarets, modelTooltipLabel, modelKeys],
  );
  const featuresSheetHeader = useMemo<SheetHeader>(
    () => ({ title: t("agentControls.features.title") }),
    [t],
  );
  const handleOpenFeatures = useCallback(() => handleOpenSheet("features"), [handleOpenSheet]);
  const hasFeatures = featureItems.length > 0 || hasPluginItems;
  return (
    <>
      {canSelectModel ? (
        <View style={styles.modelControl}>
          <CombinedModelSelector
            key={targetKey}
            providers={modelSelectorProviders}
            selectedProvider={provider}
            selectedModel={selectedModelId ?? ""}
            onSelect={handleDesktopModelSelect}
            profiles={agentProfiles}
            onApplyProfile={onApplyAgentProfile}
            onEditProfiles={onEditAgentProfiles}
            onCreateProfile={onCreateAgentProfile}
            onEditProfile={onEditAgentProfile}
            isLoading={isModelLoading}
            disabled={disabled}
            toggleAction={toggleAction}
            onOpen={onModelSelectorOpen}
            onClose={onDropdownClose}
            onRetryProvider={onRetryModelProvider}
            isRetryingProvider={isRetryingModelProvider}
            serverId={modelSelectorServerId}
            desktopPlacement="top-start"
            toolbar={modelToolbar}
            onRouterPicked={onRouterPicked}
            activeRouterId={activeRouterId}
            openRequestNonce={modelPickerOpenNonce}
          />
        </View>
      ) : null}

      <ComposerControls
        items={thinkingItems}
        shortcutKeys={effortKeys}
        surface="toolbar"
        disabled={disabled}
        openId={openSelector}
        onOpenIdChange={handleToolbarOpenChange}
      />

      {modeControl ? (
        <AgentModeControl key={targetKey} {...modeControl} onClose={onDropdownClose} />
      ) : null}

      {workflowModeControl ? (
        <WorkflowModeControl {...workflowModeControl} onClose={onDropdownClose} />
      ) : null}

      {multitaskTaskTarget ? (
        <MultitaskTaskTargetControl {...multitaskTaskTarget} surface="toolbar" />
      ) : null}

      {presentation.aggregateFeatures && hasFeatures ? (
        <>
          <Pressable
            onPress={handleOpenFeatures}
            disabled={disabled}
            style={styles.modeIconBadge}
            accessibilityRole="button"
            accessibilityLabel={t("agentControls.features.open")}
            testID="agent-controls-features"
          >
            <ComposerToolbarGlyph role="icon">
              <Settings2
                size={glyphs.icon.size}
                strokeWidth={glyphs.icon.strokeWidth}
                color={toolbarGlyphColor(theme, glyphs.icon.tone)}
              />
            </ComposerToolbarGlyph>
          </Pressable>
          <AdaptiveModalSheet
            header={featuresSheetHeader}
            visible={activeSheet === "features"}
            onClose={handleCloseSheet}
            contextBridge={sheetBridge}
            testID="agent-features-sheet"
          >
            <ComposerControls
              items={featureItems}
              surface="sheet"
              disabled={disabled}
              openId={openSelector}
              onOpenIdChange={handleSheetOpenChange}
            />
            <PluginComposerItems serverId={modelSelectorServerId} surface="sheet" />
          </AdaptiveModalSheet>
        </>
      ) : (
        <ComposerControls
          items={featureItems}
          surface="toolbar"
          disabled={disabled}
          openId={openSelector}
          onOpenIdChange={handleToolbarOpenChange}
          onActionComplete={onDropdownClose}
        />
      )}
    </>
  );
}

interface SheetAgentControlsContentProps {
  targetKey: string;
  provider: string;
  selectedModelId?: string;
  thinking: AgentThinkingControl | null;
  optionControls?: ComposerOptionControls;
  presentation: ComposerControlPresentation;
  effortKeys: ReturnType<typeof useShortcutKeys>;
  onSelectModel?: (modelId: string) => void;
  onSelectProviderAndModel?: (provider: string, modelId: string) => void;
  onApplyAgentProfile?: (profileId: string) => void;
  onEditAgentProfiles?: () => void;
  onCreateAgentProfile?: (seed: AgentProfileSeed) => Promise<AgentProfile | null> | void;
  onEditAgentProfile?: (profileId: string) => void;
  onDropdownClose?: () => void;
  onModelSelectorOpen?: () => void;
  onRetryModelProvider?: (provider: AgentProvider) => void;
  isRetryingModelProvider: boolean;
  agentProfiles: AgentProfilePicker | null;
  disabled: boolean;
  isModelLoading: boolean;
  canSelectModel: boolean;
  modelSelectorProviders: ProviderSelectorProvider[];
  modeControl: AgentModeControlValue | null;
  workflowModeControl?: WorkflowModeControlValue | null;
  multitaskTaskTarget?: MultitaskTaskTargetBinding | null;
  glyphs: ToolbarGlyphs;
  showLabels: boolean;
  modelSelectorServerId: string | null;
  canSwitchProvider: boolean;
  onRouterPicked?: (routerId: string | null) => void;
  activeRouterId?: string | null;
  modelPickerOpenNonce?: number;
  chatModeAgentId?: string;
  chatModeServerId?: string;
  chatModeIsOpenUIChat?: boolean;
  chatModeIsMaestro?: boolean;
  chatModeMaestroScope?: "workspace" | "all";
  supportsMaestro?: boolean;
}

function SheetAgentControlsContent(props: SheetAgentControlsContentProps) {
  const {
    targetKey,
    provider,
    selectedModelId,
    thinking,
    optionControls,
    presentation,
    effortKeys,
    onSelectModel,
    onSelectProviderAndModel,
    onApplyAgentProfile,
    onEditAgentProfiles,
    onCreateAgentProfile,
    onEditAgentProfile,
    onDropdownClose,
    onModelSelectorOpen,
    onRetryModelProvider,
    isRetryingModelProvider,
    agentProfiles,
    disabled,
    isModelLoading,
    canSelectModel,
    modelSelectorProviders,
    modeControl,
    workflowModeControl,
    multitaskTaskTarget,
    glyphs,
    showLabels,
    modelSelectorServerId,
    canSwitchProvider,
    onRouterPicked,
    activeRouterId,
    modelPickerOpenNonce,
    chatModeAgentId,
    chatModeServerId,
    chatModeIsOpenUIChat,
    chatModeIsMaestro = false,
    chatModeMaestroScope = "workspace",
    supportsMaestro = false,
  } = props;

  const availableProviders = useMemo(
    () => selectAvailableModelProviders(modelSelectorProviders, provider, canSwitchProvider),
    [canSwitchProvider, modelSelectorProviders, provider],
  );
  const labels = useSelectedModelLabels({
    providers: availableProviders,
    selectedProvider: provider,
    selectedModel: selectedModelId ?? "",
    isLoading: isModelLoading,
  });

  const renderSheet = useCallback(
    (sheet: CompactModelSheetRenderState) =>
      sheet.isMounted ? (
        <AgentSettingsSheetDrawer
          targetKey={targetKey}
          sheet={sheet}
          providers={modelSelectorProviders}
          selectedProvider={provider}
          selectedModel={selectedModelId ?? ""}
          selectedModelLabel={labels.selectedModelLabel}
          canSwitchProvider={canSwitchProvider}
          serverId={modelSelectorServerId}
          disabled={disabled}
          thinking={thinking}
          optionControls={optionControls}
          modeControl={modeControl}
          presentation={presentation}
          profiles={agentProfiles}
          onSelectModel={onSelectModel}
          onSelectProviderAndModel={onSelectProviderAndModel}
          onApplyProfile={onApplyAgentProfile}
          onEditProfiles={onEditAgentProfiles}
          onCreateProfile={onCreateAgentProfile}
          onEditProfile={onEditAgentProfile}
          onRetryProvider={onRetryModelProvider}
          isRetryingProvider={isRetryingModelProvider}
          workflowModeControl={workflowModeControl}
          multitaskTaskTarget={multitaskTaskTarget}
          chatModeAgentId={chatModeAgentId}
          chatModeServerId={chatModeServerId}
          chatModeIsOpenUIChat={chatModeIsOpenUIChat}
          chatModeIsMaestro={chatModeIsMaestro}
          chatModeMaestroScope={chatModeMaestroScope}
          supportsMaestro={supportsMaestro}
          onRouterPicked={onRouterPicked}
          activeRouterId={activeRouterId}
        />
      ) : null,
    [
      activeRouterId,
      agentProfiles,
      canSwitchProvider,
      chatModeAgentId,
      chatModeIsMaestro,
      chatModeIsOpenUIChat,
      chatModeMaestroScope,
      chatModeServerId,
      disabled,
      isRetryingModelProvider,
      labels.selectedModelLabel,
      modeControl,
      modelSelectorProviders,
      modelSelectorServerId,
      multitaskTaskTarget,
      onApplyAgentProfile,
      onCreateAgentProfile,
      onEditAgentProfile,
      onEditAgentProfiles,
      onRetryModelProvider,
      onSelectModel,
      onSelectProviderAndModel,
      onRouterPicked,
      optionControls,
      presentation,
      provider,
      selectedModelId,
      supportsMaestro,
      targetKey,
      thinking,
      workflowModeControl,
    ],
  );

  return canSelectModel ? (
    <CompactModelSheetShell
      targetKey={targetKey}
      selectedProvider={provider}
      selectedModel={selectedModelId ?? ""}
      triggerLabel={labels.triggerLabel}
      selectedModelLabel={labels.selectedModelLabel}
      thinkingLabel={thinking ? thinking.displayLabel : null}
      effortKeys={effortKeys}
      onOpen={onModelSelectorOpen}
      onClose={onDropdownClose}
      disabled={disabled}
      serverId={modelSelectorServerId}
      glyphs={glyphs}
      showLabels={showLabels}
      activeRouterId={activeRouterId}
      openRequestNonce={modelPickerOpenNonce}
      renderSheet={renderSheet}
    />
  ) : null;
}

function useAgentOptionControls(
  agent: { controls?: AgentOptionControl[]; options?: ProviderOptions } | null | undefined,
  onSetOption: ComposerOptionControls["onSetOption"],
): ComposerOptionControls {
  const controls = agent?.controls;
  const options = agent?.options;
  return useMemo(
    () => ({ controls: controls ?? [], options: options ?? EMPTY_OPTIONS, onSetOption }),
    [controls, onSetOption, options],
  );
}

function useStagedOptionControls(input: {
  serverId: string;
  draft: SwitchDraft | null;
  cwd: string | null | undefined;
  modelId: string | null;
  thinkingOptionId: string | null;
}): ComposerOptionControls | null {
  const { serverId, draft, cwd, modelId, thinkingOptionId } = input;
  const provider = draft?.provider ?? null;
  const getProvider = useCallback(() => provider, [provider]);
  const { optionControls, shownOptions, setOption } = useDraftProviderOptions({
    serverId: draft ? serverId : null,
    provider,
    getProvider,
    cwd,
    modeId: draft?.modeId,
    modelId,
    thinkingOptionId,
    model: draft?.options,
  });
  return useMemo(() => {
    if (!draft) return null;
    return optionControls ?? { controls: [], options: shownOptions, onSetOption: setOption };
  }, [draft, optionControls, shownOptions, setOption]);
}

function resolveActiveStagedSwitch(
  supportsProviderSwitching: boolean,
  rawStagedSwitch: SwitchDraft | null,
  liveProvider: string | undefined,
): SwitchDraft | null {
  if (!supportsProviderSwitching || !rawStagedSwitch || !liveProvider) {
    return null;
  }
  return rawStagedSwitch.provider !== liveProvider ? rawStagedSwitch : null;
}

function resolveDraftTargetModelId(
  modelId: string,
  preferredModel: string | undefined,
  nextModels: AgentModelDefinition[] | null,
): string | null {
  if (modelId) return modelId;
  if (preferredModel) return preferredModel;
  const defaultModel = nextModels?.find((m) => m.isDefault);
  return defaultModel?.id ?? nextModels?.[0]?.id ?? null;
}

function resolveDraftThinkingOptionId(
  targetModelId: string | null,
  targetModel: AgentModelDefinition | undefined,
  thinkingByModel: Record<string, string> | undefined,
): string | null {
  const preferred = targetModelId ? thinkingByModel?.[targetModelId] : undefined;
  if (preferred) return preferred;
  return targetModel?.defaultThinkingOptionId ?? targetModel?.thinkingOptions?.[0]?.id ?? null;
}

function resolveDraftModeId(
  preferredMode: string | undefined,
  nextEntry: ReturnType<typeof resolveProviderSnapshotEntry>,
): string | null {
  if (preferredMode) return preferredMode;
  return nextEntry?.defaultModeId ?? nextEntry?.modes?.[0]?.id ?? null;
}

function buildStagedProviderSwitchDraft(input: {
  nextProvider: string;
  modelId: string;
  snapshotEntries: ReturnType<typeof useProvidersSnapshot>["entries"];
  providerPreferences: ReturnType<typeof useFormPreferences>["preferences"]["providerPreferences"];
}) {
  const { nextProvider, modelId, snapshotEntries, providerPreferences } = input;
  const nextEntry = resolveProviderSnapshotEntry(snapshotEntries, nextProvider);
  const nextModels = filterSelectableModels(nextEntry?.models ?? null);
  const preferred = providerPreferences?.[nextProvider];
  const targetModelId = resolveDraftTargetModelId(modelId, preferred?.model, nextModels);
  const targetModel = nextModels?.find((m) => m.id === targetModelId);
  return {
    provider: nextProvider,
    model: targetModelId,
    thinkingOptionId: resolveDraftThinkingOptionId(
      targetModelId,
      targetModel,
      preferred?.thinkingByModel,
    ),
    modeId: resolveDraftModeId(preferred?.mode, nextEntry),
    remembered: preferred?.options ?? {},
  };
}

function resolveAgentModelSelectionWithStagedSwitch(input: {
  models: AgentModelDefinition[] | null;
  agent: AgentControlsSlice;
  activeStagedSwitch: SwitchDraft | null;
}) {
  const { models, agent, activeStagedSwitch } = input;
  return resolveAgentModelSelection({
    models,
    runtimeModelId: activeStagedSwitch ? null : agent?.runtimeModelId,
    configuredModelId: activeStagedSwitch ? activeStagedSwitch.model : agent?.model,
    runtimeThinkingOptionId: activeStagedSwitch ? null : agent?.runtimeThinkingOptionId,
    explicitThinkingOptionId: activeStagedSwitch
      ? activeStagedSwitch.thinkingOptionId
      : agent?.thinkingOptionId,
  });
}

function readProviderSwitchPlan(input: {
  agentProvider: string;
  serverId: string;
  nextProvider: string;
  targetServerId?: string | null;
  activeModelId: string | null;
  modelId: string;
  supportsProviderSwap: boolean;
  nextHost: string;
}) {
  return planProviderSwitch({
    currentProvider: input.agentProvider,
    currentServerId: input.serverId,
    nextProvider: input.nextProvider,
    nextServerId: input.targetServerId,
    currentModelId: input.activeModelId,
    nextModelId: input.modelId,
    supportsProviderSwap: input.supportsProviderSwap,
    targetSupportsSnapshotTransfer:
      useSessionStore.getState().sessions[input.nextHost]?.serverInfo?.features
        ?.agentSnapshotTransfer === true,
    targetClientConnected: getHostRuntimeStore().getClient(input.nextHost) !== null,
  });
}

function resolveControlledAgentControlsProps(input: {
  effectiveProvider: string | undefined;
  liveProvider: string;
  selectedModelId: string | null;
  selectedThinkingId: string | null;
  thinkingOptions: AgentControlOption[];
  canSwitchProvider: boolean;
  handleSelectProviderAndModel: (
    provider: string,
    modelId: string,
    serverId?: string | null,
  ) => void;
  snapshotIsLoading: boolean;
  selectedProviderIsLoading: boolean;
}) {
  return {
    provider: input.effectiveProvider ?? input.liveProvider,
    selectedModelId: input.selectedModelId ?? undefined,
    selectedThinkingOptionId: input.selectedThinkingId ?? undefined,
    thinkingOptions: input.thinkingOptions.length > 0 ? input.thinkingOptions : undefined,
    onSelectProviderAndModel: input.canSwitchProvider
      ? input.handleSelectProviderAndModel
      : undefined,
    isModelLoading: input.snapshotIsLoading || input.selectedProviderIsLoading,
  };
}

interface AgentControlTriggerData {
  agent: NonNullable<AgentControlsSlice>;
  client: ReturnType<typeof useSessionStore.getState>["sessions"][string]["client"] | null;
  supportsProviderSwitching: boolean;
  supportsProviderSwap: boolean;
  supportsSnapshotTransfer: boolean;
  canSwitchProvider: boolean;
  activeStagedSwitch: SwitchDraft | null;
  pendingProviderSwitch: ReturnType<typeof usePendingProviderSwitch>;
  stagedRouterTarget: ReturnType<typeof useStagedRouterTarget>;
  disabledModelIdsByProvider: DisabledModelIdsByProvider;
  crossHostProviders: ProviderSelectorProvider[];
  displayProvider: string;
  displayModelId: string | null;
  snapshotEntries: ReturnType<typeof useProvidersSnapshot>["entries"];
  snapshotIsLoading: boolean;
  snapshotIsRefreshing: boolean;
  refreshSnapshot: ReturnType<typeof useProvidersSnapshot>["refresh"];
  refetchSnapshotIfStale: ReturnType<typeof useProvidersSnapshot>["refetchIfStale"];
  effectiveProvider: string;
  snapshotSelectedEntry: ProviderSnapshotEntry | null;
  models: AgentModelDefinition[] | null;
  modelSelection: ReturnType<typeof resolveAgentModelSelection>;
  thinkingOptions: AgentControlOption[];
  isModelLoading: boolean;
}

function useAgentControlFullModel({
  serverId,
  agentId,
  triggerData,
}: {
  serverId: string;
  agentId: string;
  triggerData: AgentControlTriggerData;
}) {
  const {
    agent,
    client,
    supportsProviderSwitching,
    supportsProviderSwap,
    supportsSnapshotTransfer,
    activeStagedSwitch,
    snapshotEntries,
    snapshotSelectedEntry,
    effectiveProvider,
    models,
    modelSelection,
    disabledModelIdsByProvider,
    crossHostProviders,
    pendingProviderSwitch,
  } = triggerData;
  const { preferences, updatePreferences } = useFormPreferences();
  const toast = useToast();
  const { t } = useTranslation();
  const { config } = useDaemonConfig(serverId);
  const supportsWorkflowModes = useHostFeature(serverId, "workflowModes");
  const {
    usesPaseoWorkflowModes,
    isOpenUIChat,
    isMaestroChat,
    maestroScope,
    supportsMaestro,
    modeControl: liveWorkflowAwareModeControl,
    workflowModeControl: liveWorkflowModeControl,
  } = useModeControls(serverId, agentId, supportsWorkflowModes);
  useForceAgentMode(serverId, agentId, usesPaseoWorkflowModes);
  useForceWorkflowAgentMode(serverId, agentId, isOpenUIChat);
  const liveModeControl = liveWorkflowAwareModeControl;
  const { openNonce: modelPickerOpenNonce, retry: retryAfterModelPick } =
    useModelPickerRequest(agentId);
  const stagedRouterTarget = useStagedRouterTarget(serverId, pendingProviderSwitch);

  const agentProviderDefinitions = useMemo(
    () => buildAgentProviderDefinitions(effectiveProvider, snapshotEntries),
    [effectiveProvider, snapshotEntries],
  );
  const agentProviderModels = useMemo(
    () => buildAgentProviderModels(effectiveProvider, models),
    [effectiveProvider, models],
  );
  const agentModelSelectorProviders = useMemo(
    () =>
      buildModelSelectorProviders({
        snapshotEntries,
        snapshotSelectedEntry,
        serverId,
        providerDefinitions: agentProviderDefinitions,
        modelsByProvider: agentProviderModels,
        supportsProviderSwitching,
        supportsSnapshotTransfer,
        crossHostProviders,
        disabledModelIdsByProvider,
        selectedProvider: effectiveProvider,
      }),
    [
      agentProviderDefinitions,
      agentProviderModels,
      crossHostProviders,
      disabledModelIdsByProvider,
      effectiveProvider,
      serverId,
      snapshotEntries,
      snapshotSelectedEntry,
      supportsProviderSwitching,
      supportsSnapshotTransfer,
    ],
  );

  const modelOptions = useMemo<AgentControlOption[]>(
    () => (models ?? []).map((model) => ({ id: model.id, label: model.label })),
    [models],
  );

  const agentProvider = agent.provider;
  const activeModelId = modelSelection.activeModelId;

  const stagedModeOptions = useMemo<AgentMode[]>(() => {
    if (!activeStagedSwitch || !snapshotSelectedEntry?.modes) return [];
    return snapshotSelectedEntry.modes.map((mode) => ({
      id: mode.id,
      label: mode.label,
      description: mode.description ?? "",
    }));
  }, [activeStagedSwitch, snapshotSelectedEntry?.modes]);

  const handleSelectStagedMode = useCallback(
    (modeId: string) => {
      useStagedProviderSwitchStore.getState().patch(serverId, agentId, {
        modeId,
      });
    },
    [agentId, serverId],
  );

  const modeControl = useMemo<AgentModeControlValue | null>(() => {
    if (usesPaseoWorkflowModes || isOpenUIChat) return null;
    if (!activeStagedSwitch) return liveModeControl;
    if (stagedModeOptions.length === 0) return null;
    return {
      provider: activeStagedSwitch.provider,
      providerDefinitions: agentProviderDefinitions,
      modeOptions: stagedModeOptions,
      selectedModeId:
        activeStagedSwitch.modeId ??
        snapshotSelectedEntry?.defaultModeId ??
        stagedModeOptions[0]?.id ??
        null,
      onSelectMode: handleSelectStagedMode,
      disabled: !client,
    };
  }, [
    activeStagedSwitch,
    agentProviderDefinitions,
    client,
    handleSelectStagedMode,
    liveModeControl,
    snapshotSelectedEntry?.defaultModeId,
    stagedModeOptions,
    usesPaseoWorkflowModes,
    isOpenUIChat,
  ]);
  const commandCenterModes = toCommandCenterModes(modeControl);
  const modeProviderDefinitions = getModeProviderDefinitions(modeControl);

  const stagedOptionControls = useStagedOptionControls({
    serverId,
    draft: activeStagedSwitch,
    cwd: agent.cwd,
    modelId: modelSelection.activeModelId,
    thinkingOptionId: modelSelection.selectedThinkingId,
  });

  const applyLiveModel = useCallback(
    (modelId: string) => {
      if (!client || !agentProvider) {
        return;
      }
      const persistModel = () =>
        updatePreferences((current) =>
          mergeProviderPreferences({
            preferences: current,
            provider: agentProvider,
            updates: { model: modelId },
          }),
        );
      void setLiveAgentModel({
        serverId,
        agentId,
        modelId,
        expectedProvider: agentProvider,
      })
        .then((applied) => (applied ? persistModel() : undefined))
        .catch((error) => {
          console.warn("[AgentControls] setAgentModel or persist preference failed", error);
          toast.error(toErrorMessage(error));
        });
    },
    [agentId, agentProvider, client, serverId, toast, updatePreferences],
  );

  const retryPickedModel = useCallback(
    async (pick: {
      provider: string;
      modelId: string;
      targetServerId: string;
      clearRouter: boolean;
      routerId?: string | null;
    }) => {
      useModelPickerRequestStore.getState().clearIntent();
      clearProviderSwitch(serverId, agentId);
      const retryClient = getHostRuntimeStore().getClient(serverId);
      if (!retryClient) {
        return;
      }
      const workspaceId =
        useSessionStore.getState().sessions[serverId]?.agents.get(agentId)?.workspaceId ?? null;
      const ports =
        pick.provider !== agentProvider ||
        pick.targetServerId !== serverId ||
        (agentProvider === "opencode" &&
          pick.provider === "opencode" &&
          opencodeModelSwitchCrossesProvider(activeModelId, pick.modelId));
      if (ports) {
        startPortingActivity(serverId, agentId, { toProvider: pick.provider });
      }
      try {
        await commitPickedModelAndRetry({
          client: retryClient,
          serverId,
          agentId,
          provider: pick.provider,
          modelId: pick.modelId,
          currentProvider: agentProvider,
          currentModelId: activeModelId,
          targetServerId: pick.targetServerId,
          clearRouter: pick.clearRouter,
          ...(pick.routerId !== undefined ? { routerId: pick.routerId } : {}),
          workspaceId,
          persistPreference: (nextProvider, nextModelId) =>
            updatePreferences((current) =>
              mergeProviderPreferences({
                preferences: current,
                provider: nextProvider as AgentProvider,
                updates: { model: nextModelId || undefined },
              }),
            ),
          navigate: ({
            serverId: nextServerId,
            agentId: nextAgentId,
            workspaceId: nextWorkspaceId,
          }) => {
            navigateToAgent({
              serverId: nextServerId,
              agentId: nextAgentId,
              ...(nextWorkspaceId ? { workspaceId: nextWorkspaceId } : {}),
            });
          },
        });
      } catch (error: unknown) {
        console.warn("[AgentControls] switch model and retry failed", error);
        toast.error(toErrorMessage(error));
      } finally {
        if (ports) {
          finishPortingActivity(serverId, agentId);
        }
      }
    },
    [activeModelId, agentId, agentProvider, serverId, toast, updatePreferences],
  );

  const handleSelectModel = useCallback(
    (modelId: string) => {
      if (activeStagedSwitch) {
        const nextModel = models?.find((candidate) => candidate.id === modelId);
        const preferredThinking =
          preferences.providerPreferences?.[activeStagedSwitch.provider]?.thinkingByModel?.[
            modelId
          ];
        const nextThinking =
          preferredThinking ??
          nextModel?.defaultThinkingOptionId ??
          nextModel?.thinkingOptions?.[0]?.id ??
          null;
        useStagedProviderSwitchStore.getState().patch(serverId, agentId, {
          model: modelId,
          thinkingOptionId: nextThinking,
        });
        return;
      }
      if (retryAfterModelPick) {
        if (!agentProvider) return;
        void retryPickedModel({
          provider: agentProvider,
          modelId,
          targetServerId: serverId,
          clearRouter: Boolean(agent.modelRouterId),
        });
        return;
      }
      if (updateStagedProviderModel(serverId, agentId, modelId)) {
        return;
      }
      applyLiveModel(modelId);
    },
    [
      activeStagedSwitch,
      agent.modelRouterId,
      agentId,
      agentProvider,
      applyLiveModel,
      models,
      preferences.providerPreferences,
      retryAfterModelPick,
      retryPickedModel,
      serverId,
    ],
  );

  const handleSelectProviderAndModel = useCallback(
    (nextProvider: string, modelId: string, targetServerId?: string | null) => {
      if (!agentProvider) return;
      const nextHost = (targetServerId ?? "").trim() || serverId;
      const planInput = {
        agentProvider,
        serverId,
        nextProvider,
        targetServerId,
        activeModelId,
        modelId,
        supportsProviderSwap,
        nextHost,
      };
      if (retryAfterModelPick) {
        const plan = readProviderSwitchPlan(planInput);
        if (plan.kind === "reject") {
          toast.error(t(plan.messageKey));
          return;
        }
        void retryPickedModel({
          provider: nextProvider,
          modelId,
          targetServerId: plan.targetHost,
          clearRouter: Boolean(agent.modelRouterId),
        });
        return;
      }
      if (
        nextProvider === agentProvider &&
        nextHost === serverId &&
        !isStagedProviderSwitchInFlight(serverId, agentId)
      ) {
        clearStagedProviderSwitch(serverId, agentId);
        clearProviderSwitch(serverId, agentId);
        const liveModelId = agent.runtimeModelId ?? agent.model ?? null;
        if (modelId && modelId !== liveModelId) {
          applyLiveModel(modelId);
        }
        return;
      }
      if (supportsProviderSwitching && nextHost === serverId) {
        useStagedProviderSwitchStore.getState().stage(
          serverId,
          agentId,
          buildStagedProviderSwitchDraft({
            nextProvider,
            modelId,
            snapshotEntries,
            providerPreferences: preferences.providerPreferences,
          }),
        );
        return;
      }
      const plan = readProviderSwitchPlan(planInput);
      if (plan.kind === "reject") {
        toast.error(t(plan.messageKey));
        return;
      }
      stageProviderSwitch(serverId, agentId, {
        kind: "model",
        targetServerId: plan.targetHost,
        provider: nextProvider,
        modelId,
        clearRouter: Boolean(agent.modelRouterId),
      });
      toast.show(t("agentControls.provider.pendingOnNextMessage"), { variant: "info" });
    },
    [
      activeModelId,
      agent.model,
      agent.modelRouterId,
      agent.runtimeModelId,
      agentId,
      agentProvider,
      applyLiveModel,
      preferences.providerPreferences,
      retryAfterModelPick,
      retryPickedModel,
      serverId,
      snapshotEntries,
      supportsProviderSwap,
      supportsProviderSwitching,
      t,
      toast,
    ],
  );

  const handleSelectCommandCenterModel = useCallback(
    (provider: AgentProvider, modelId: string, targetServerId?: string | null) => {
      if (supportsProviderSwitching || supportsProviderSwap || supportsSnapshotTransfer) {
        handleSelectProviderAndModel(provider, modelId, targetServerId);
        return;
      }
      handleSelectModel(modelId);
    },
    [
      handleSelectModel,
      handleSelectProviderAndModel,
      supportsProviderSwap,
      supportsProviderSwitching,
      supportsSnapshotTransfer,
    ],
  );

  const handleStageAgentProfileSwitch = useCallback(
    (resolved: MaterializedAgentProfile) => {
      if (!supportsProviderSwitching) return;
      const nextEntry = resolveProviderSnapshotEntry(snapshotEntries, resolved.provider);
      const modeIds = resolveSnapshotModeIds(nextEntry);
      const validModeId =
        resolved.modeId && (!modeIds || modeIds.includes(resolved.modeId))
          ? resolved.modeId
          : (nextEntry?.defaultModeId ?? nextEntry?.modes?.[0]?.id ?? null);
      useStagedProviderSwitchStore.getState().stage(serverId, agentId, {
        provider: resolved.provider,
        model: resolved.modelId ?? null,
        modeId: validModeId,
        thinkingOptionId: resolved.thinkingOptionId ?? null,
        providerOptions: resolved.options ? { ...resolved.options } : {},
      });
    },
    [agentId, serverId, snapshotEntries, supportsProviderSwitching],
  );

  const handleClearStagedSwitchOnProfile = useCallback(() => {
    clearStagedProviderSwitch(serverId, agentId);
  }, [agentId, serverId]);

  const profileProviders = useMemo(() => {
    if (supportsProviderSwitching) {
      return agentModelSelectorProviders.map((entry) => entry.id);
    }
    return agentProvider ? [agentProvider] : [];
  }, [agentModelSelectorProviders, agentProvider, supportsProviderSwitching]);
  const liveSnapshotEntry = useMemo(
    () => resolveProviderSnapshotEntry(snapshotEntries, agentProvider),
    [snapshotEntries, agentProvider],
  );
  const profileModeIds = useMemo(
    () => resolveSnapshotModeIds(liveSnapshotEntry),
    [liveSnapshotEntry],
  );
  const profileTarget = useMemo<AgentProfileApplyTarget>(
    () => ({
      kind: "agent",
      agentId,
      availableModeIds: profileModeIds,
      currentProvider: agentProvider,
      isSwitchInFlight: () => isStagedProviderSwitchInFlight(serverId, agentId),
      onApplySameProvider: handleClearStagedSwitchOnProfile,
      onStageProviderSwitch: supportsProviderSwitching ? handleStageAgentProfileSwitch : undefined,
    }),
    [
      agentId,
      agentProvider,
      handleClearStagedSwitchOnProfile,
      handleStageAgentProfileSwitch,
      profileModeIds,
      serverId,
      supportsProviderSwitching,
    ],
  );
  const agentProfiles = useAgentProfilePicker({
    serverId,
    availableProviders: profileProviders,
    target: profileTarget,
  });
  const handleEditAgentProfiles = useEditAgentProfilesNavigation(serverId, agentProfiles !== null);

  const handleSelectThinkingOption = useCallback(
    (thinkingOptionId: string) => {
      if (activeStagedSwitch) {
        useStagedProviderSwitchStore.getState().patch(serverId, agentId, {
          thinkingOptionId,
        });
        return;
      }
      if (!client || !agentProvider) {
        return;
      }
      if (activeModelId) {
        void updatePreferences((current) =>
          mergeProviderPreferences({
            preferences: current,
            provider: agentProvider,
            updates: {
              model: activeModelId,
              thinkingByModel: {
                [activeModelId]: thinkingOptionId,
              },
            },
          }),
        ).catch((error) => {
          console.warn("[AgentControls] persist thinking preference failed", error);
        });
      }
      void setLiveAgentThinkingOption({
        serverId,
        agentId,
        thinkingOptionId,
        expectedProvider: agentProvider,
      })
        .then((notice) => showProviderNoticeToast(toast, notice))
        .catch((error) => {
          console.warn("[AgentControls] setAgentThinkingOption failed", error);
          toast.error(toErrorMessage(error));
        });
    },
    [
      activeModelId,
      activeStagedSwitch,
      agentId,
      agentProvider,
      client,
      serverId,
      toast,
      updatePreferences,
    ],
  );

  const handleSetOption = useCallback(
    (key: string, value: unknown) => {
      if (!client || !agentProvider) {
        return;
      }
      void updatePreferences((current) =>
        mergeProviderPreferences({
          preferences: current,
          provider: agentProvider,
          updates: {
            options: {
              [key]: value,
            },
          },
        }),
      ).catch((error) => {
        console.warn("[AgentControls] persist option preference failed", error);
      });
      void setLiveAgentOptions({
        serverId,
        agentId,
        patch: { [key]: value },
        expectedProvider: agentProvider,
      })
        .then((notice) => showProviderNoticeToast(toast, notice))
        .catch((error) => {
          console.warn("[AgentControls] setAgentOptions failed", error);
          toast.error(toErrorMessage(error));
        });
    },
    [agentId, agentProvider, client, serverId, toast, updatePreferences],
  );

  const liveOptionControls = useAgentOptionControls(agent, handleSetOption);
  const agentOptionControls = stagedOptionControls ?? liveOptionControls;

  const commandCenterModelSelectorProviders = useMemo(
    () =>
      agentModelSelectorProviders.filter(
        (provider) => !provider.serverId || provider.serverId === serverId,
      ),
    [agentModelSelectorProviders, serverId],
  );

  const commandCenterControls = useMemo<AgentControlCommandCenterSource>(
    () => ({
      serverId,
      ownerKey: agentId,
      provider: effectiveProvider,
      providerDefinitions: modeProviderDefinitions,
      profiles: agentProfiles,
      models: {
        providers: commandCenterModelSelectorProviders,
        selectedProvider: effectiveProvider,
        selectedModelId: activeModelId,
        select: handleSelectCommandCenterModel,
      },
      thinking: {
        options: modelSelection.thinkingOptions,
        selectedId: modelSelection.selectedThinkingId,
        select: handleSelectThinkingOption,
      },
      modes: commandCenterModes,
      optionControls: client ? agentOptionControls : null,
    }),
    [
      activeModelId,
      agentId,
      commandCenterModelSelectorProviders,
      agentOptionControls,
      agentProfiles,
      client,
      commandCenterModes,
      effectiveProvider,
      handleSelectCommandCenterModel,
      handleSelectThinkingOption,
      modeProviderDefinitions,
      modelSelection.selectedThinkingId,
      modelSelection.thinkingOptions,
      serverId,
    ],
  );

  const handleRouterPicked = useCallback(
    (routerId: string | null) => {
      if (!agent) {
        return;
      }
      if (routerId) {
        const pickedRouter = config?.modelRouters?.routers.find((entry) => entry.id === routerId);
        const staged = pickedRouter
          ? routerPickAsModel({ targetServerId: serverId, routerId, router: pickedRouter })
          : null;
        if (retryAfterModelPick && staged) {
          void retryPickedModel({
            provider: staged.provider,
            modelId: staged.modelId,
            targetServerId: staged.targetServerId,
            clearRouter: false,
            routerId: staged.routerId,
          });
          return;
        }
        stageProviderSwitch(
          serverId,
          agentId,
          staged ?? { kind: "router", targetServerId: serverId, routerId },
        );
      } else {
        if (!agentProvider) {
          return;
        }
        if (retryAfterModelPick) {
          void retryPickedModel({
            provider: agentProvider,
            modelId: agent.runtimeModelId ?? agent.model ?? "",
            targetServerId: serverId,
            clearRouter: true,
          });
          return;
        }
        stageProviderSwitch(serverId, agentId, {
          kind: "model",
          targetServerId: serverId,
          provider: agentProvider,
          modelId: agent.runtimeModelId ?? agent.model ?? "",
          clearRouter: true,
        });
      }
      toast.show(t("agentControls.provider.pendingOnNextMessage"), { variant: "info" });
    },
    [
      agent,
      agentId,
      agentProvider,
      config?.modelRouters?.routers,
      retryAfterModelPick,
      retryPickedModel,
      serverId,
      t,
      toast,
    ],
  );

  const liveTaskTarget = useLiveMultitaskTaskTarget(serverId, agentId);
  const multitaskTaskTarget = useMemo(
    () =>
      liveWorkflowModeControl?.selectedWorkflowModeId === "multitask"
        ? {
            serverId,
            providers: agentModelSelectorProviders,
            disabled: client === null,
            target: liveTaskTarget.target,
            onChange: liveTaskTarget.onChange,
          }
        : null,
    [
      agentModelSelectorProviders,
      client,
      liveTaskTarget.onChange,
      liveTaskTarget.target,
      liveWorkflowModeControl?.selectedWorkflowModeId,
      serverId,
    ],
  );

  return {
    agentModelSelectorProviders,
    modelOptions,
    modeControl,
    workflowModeControl: liveWorkflowModeControl,
    multitaskTaskTarget,
    agentOptionControls,
    agentProfiles,
    handleEditAgentProfiles,
    handleSelectModel,
    handleSelectProviderAndModel,
    handleSelectThinkingOption,
    commandCenterControls,
    handleRouterPicked,
    activeRouterId: resolveDisplayRouterId(pendingProviderSwitch, agent.modelRouterId),
    modelPickerOpenNonce,
    isOpenUIChat,
    isMaestroChat,
    maestroScope,
    supportsMaestro,
    stagedRouterTarget,
  };
}

interface CompactAgentControlsToolbarInputs {
  sheet: CompactModelSheetRenderState;
  presentation: ComposerControlPresentation;
  selectedModelLabel: string;
  onRetryModelProvider: (provider: AgentProvider) => void;
}

/**
 * Single deferred owner for compact live agent controls: mounts after workspace reveal (or
 * immediately when the user opens the sheet), runs `useAgentControlFullModel` once, serves
 * Command Center actions and keyboard shortcuts, and lazily mounts the shared drawer while open.
 */
function CompactAgentControlsDeferredHost({
  serverId,
  agentId,
  targetKey,
  triggerData,
  toolbar,
}: {
  serverId: string;
  agentId: string;
  targetKey: string;
  triggerData: AgentControlTriggerData;
  toolbar: CompactAgentControlsToolbarInputs | null;
}) {
  const full = useAgentControlFullModel({ serverId, agentId, triggerData });
  const profileEditor = useAgentProfileEditor(toolbar ? serverId : null, targetKey);
  const disabled = !triggerData.client;
  const thinking = useAgentThinkingControl({
    thinkingOptions: triggerData.thinkingOptions,
    selectedThinkingOptionId: triggerData.modelSelection.selectedThinkingId ?? undefined,
    onSelectThinkingOption: full.handleSelectThinkingOption,
  });
  useAgentModeCycleShortcut(toolbar ? full.modeControl : null);
  useEffortCycleShortcut(toolbar ? thinking : null, disabled);
  const profileActions = useMemo(
    () => resolveAgentProfileEditorActions(full.agentProfiles !== null, profileEditor),
    [full.agentProfiles, profileEditor],
  );

  return (
    <>
      {toolbar ? profileEditor.element : null}
      <AgentControlCommandCenterRegistration
        sourceId={`agent:${serverId}:${agentId}`}
        enabled={Boolean(triggerData.client)}
        controls={full.commandCenterControls}
      />
      {toolbar?.sheet.isMounted ? (
        <AgentSettingsSheetDrawer
          targetKey={targetKey}
          sheet={toolbar.sheet}
          providers={full.agentModelSelectorProviders}
          selectedProvider={triggerData.displayProvider}
          selectedModel={triggerData.displayModelId ?? ""}
          selectedModelLabel={toolbar.selectedModelLabel}
          canSwitchProvider={triggerData.canSwitchProvider}
          chatModeAgentId={agentId}
          chatModeServerId={serverId}
          chatModeIsOpenUIChat={Boolean(full.isOpenUIChat)}
          chatModeIsMaestro={Boolean(full.isMaestroChat)}
          chatModeMaestroScope={full.maestroScope}
          supportsMaestro={full.supportsMaestro}
          workflowModeControl={full.workflowModeControl}
          multitaskTaskTarget={full.multitaskTaskTarget}
          serverId={serverId}
          disabled={disabled}
          thinking={thinking}
          optionControls={full.agentOptionControls}
          modeControl={full.modeControl}
          presentation={toolbar.presentation}
          profiles={full.agentProfiles}
          onSelectModel={full.handleSelectModel}
          onSelectProviderAndModel={full.handleSelectProviderAndModel}
          onApplyProfile={full.agentProfiles?.applyProfile}
          onEditProfiles={full.handleEditAgentProfiles}
          onCreateProfile={profileActions.create}
          onEditProfile={profileActions.edit}
          onRetryProvider={toolbar.onRetryModelProvider}
          isRetryingProvider={triggerData.snapshotIsRefreshing}
          onRouterPicked={full.handleRouterPicked}
          activeRouterId={full.activeRouterId}
        />
      ) : null}
    </>
  );
}

function CompactAgentControlsDeferredToolbarHost({
  serverId,
  agentId,
  targetKey,
  triggerData,
  sheet,
  presentation,
  selectedModelLabel,
  onRetryModelProvider,
}: {
  serverId: string;
  agentId: string;
  targetKey: string;
  triggerData: AgentControlTriggerData;
  sheet: CompactModelSheetRenderState;
  presentation: ComposerControlPresentation;
  selectedModelLabel: string;
  onRetryModelProvider: (provider: AgentProvider) => void;
}) {
  const toolbar = useMemo<CompactAgentControlsToolbarInputs>(
    () => ({ sheet, presentation, selectedModelLabel, onRetryModelProvider }),
    [onRetryModelProvider, presentation, selectedModelLabel, sheet],
  );
  return (
    <AfterWorkspaceSwitch key={targetKey} needed={sheet.isMounted}>
      <CompactAgentControlsDeferredHost
        serverId={serverId}
        agentId={agentId}
        targetKey={targetKey}
        triggerData={triggerData}
        toolbar={toolbar}
      />
    </AfterWorkspaceSwitch>
  );
}

const COMPACT_DENSITY_CONTROLS_BASE = {
  hasModel: true,
  hasThinking: false,
  hasMode: false,
  features: [] as readonly [],
  pluginItemsWidth: 0,
};

function CompactAgentControlsToolbar({
  serverId,
  agentId,
  targetKey,
  triggerData,
  onDropdownClose,
  onModelSelectorOpen,
  onRetryModelProvider,
}: {
  serverId: string;
  agentId: string;
  targetKey: string;
  triggerData: AgentControlTriggerData;
  onDropdownClose?: () => void;
  onModelSelectorOpen: () => void;
  onRetryModelProvider: (provider: AgentProvider) => void;
}) {
  const { t } = useTranslation();
  const isCompactFormFactor = useIsCompactFormFactor();
  const toolbarSizing = controlSizingForLayout(isCompactFormFactor);
  const toolbarGeometry = useMemo(() => composerToolbarGeometry(toolbarSizing), [toolbarSizing]);
  const { fontScale } = useWindowDimensions();
  const [density, setDensity] = useState<ComposerControlDensity>("compact");
  const densityRef = useRef<ComposerControlDensity>("compact");
  const availableWidthRef = useRef(0);

  const disabled = !triggerData.client;
  const effortKeys = useShortcutKeys(
    triggerData.thinkingOptions.length > 1 && !disabled ? "paseo.message-input.effort-cycle" : null,
  );
  const presentation = useMemo(() => resolveComposerControlPresentation(density), [density]);
  const layoutContextValue = useMemo(
    () => ({
      glyphs: toolbarGeometry.glyphs,
      presentation,
    }),
    [presentation, toolbarGeometry],
  );
  const updateDensityForWidth = useCallback(
    (availableWidth: number) => {
      const nextDensity = resolveComposerControlDensity({
        availableWidth,
        currentDensity: densityRef.current,
        controls: { ...COMPACT_DENSITY_CONTROLS_BASE, fontScale },
        geometry: toolbarGeometry,
        minimumDensity: "compact",
      });
      if (nextDensity === densityRef.current) return;
      densityRef.current = nextDensity;
      setDensity(nextDensity);
    },
    [fontScale, toolbarGeometry],
  );
  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const availableWidth = readMeasuredWidth(event);
      if (availableWidth === null) return;
      availableWidthRef.current = availableWidth;
      updateDensityForWidth(availableWidth);
    },
    [updateDensityForWidth],
  );
  useEffect(() => {
    if (availableWidthRef.current > 0) {
      updateDensityForWidth(availableWidthRef.current);
    }
  }, [updateDensityForWidth]);

  const selectedModelLabel = useMemo(
    () =>
      resolveSingleProviderSelectedModelLabel({
        entry: triggerData.snapshotSelectedEntry,
        selectedProvider: triggerData.displayProvider,
        selectedModel: triggerData.displayModelId ?? "",
        isLoading: triggerData.isModelLoading,
      }),
    [
      triggerData.displayProvider,
      triggerData.isModelLoading,
      triggerData.displayModelId,
      triggerData.snapshotSelectedEntry,
    ],
  );
  const thinkingLabel =
    triggerData.thinkingOptions.length > 0
      ? findOptionLabel(
          triggerData.thinkingOptions,
          triggerData.modelSelection.selectedThinkingId ?? undefined,
          triggerData.thinkingOptions[0]?.label ?? t("agentControls.thinking.unknown"),
        )
      : null;

  const renderDeferredSheet = useCallback(
    (sheet: CompactModelSheetRenderState) => (
      <CompactAgentControlsDeferredToolbarHost
        serverId={serverId}
        agentId={agentId}
        targetKey={targetKey}
        triggerData={triggerData}
        sheet={sheet}
        presentation={presentation}
        selectedModelLabel={selectedModelLabel}
        onRetryModelProvider={onRetryModelProvider}
      />
    ),
    [
      agentId,
      onRetryModelProvider,
      presentation,
      selectedModelLabel,
      serverId,
      targetKey,
      triggerData,
    ],
  );

  return (
    <ComposerControlLayoutProvider value={layoutContextValue}>
      <View
        style={styles.container}
        onLayout={handleLayout}
        testID="agent-controls-toolbar"
        dataSet={agentControlsToolbarDataSet}
      >
        <CompactModelSheetShell
          targetKey={targetKey}
          selectedProvider={triggerData.displayProvider}
          selectedModel={triggerData.displayModelId ?? ""}
          triggerLabel={selectedModelLabel}
          activeRouterId={resolveDisplayRouterId(
            triggerData.pendingProviderSwitch,
            triggerData.agent.modelRouterId,
          )}
          selectedModelLabel={selectedModelLabel}
          thinkingLabel={thinkingLabel}
          effortKeys={effortKeys}
          onOpen={onModelSelectorOpen}
          onClose={onDropdownClose}
          disabled={disabled}
          serverId={serverId}
          glyphs={layoutContextValue.glyphs}
          showLabels={presentation.showModelLabel}
          renderSheet={renderDeferredSheet}
        />
      </View>
    </ComposerControlLayoutProvider>
  );
}

function DesktopAgentControls({
  serverId,
  agentId,
  targetKey,
  triggerData,
  onDropdownClose,
  onModelSelectorOpen,
  onRetryModelProvider,
  isCompactLayout,
}: {
  serverId: string;
  agentId: string;
  targetKey: string;
  triggerData: AgentControlTriggerData;
  onDropdownClose?: () => void;
  onModelSelectorOpen: () => void;
  onRetryModelProvider: (provider: AgentProvider) => void;
  isCompactLayout?: boolean;
}) {
  const full = useAgentControlFullModel({ serverId, agentId, triggerData });
  const profileEditor = useAgentProfileEditor(serverId, targetKey);
  const profileActions = resolveAgentProfileEditorActions(
    full.agentProfiles !== null,
    profileEditor,
  );
  const resolvedControlProps = resolveControlledAgentControlsProps({
    effectiveProvider: triggerData.displayProvider,
    liveProvider: triggerData.agent.provider,
    selectedModelId: triggerData.displayModelId,
    selectedThinkingId: triggerData.modelSelection.selectedThinkingId,
    thinkingOptions: triggerData.thinkingOptions,
    canSwitchProvider: triggerData.canSwitchProvider,
    handleSelectProviderAndModel: full.handleSelectProviderAndModel,
    snapshotIsLoading: triggerData.snapshotIsLoading,
    selectedProviderIsLoading: triggerData.snapshotSelectedEntry?.status === "loading",
  });

  return (
    <>
      <AfterWorkspaceSwitch key={targetKey}>
        <AgentControlCommandCenterRegistration
          sourceId={`agent:${serverId}:${agentId}`}
          enabled={Boolean(triggerData.client)}
          controls={full.commandCenterControls}
        />
      </AfterWorkspaceSwitch>
      {profileEditor.element}
      <ControlledAgentControls
        targetKey={targetKey}
        {...resolvedControlProps}
        modelSelectorProviders={full.agentModelSelectorProviders}
        modelOptions={full.modelOptions}
        onSelectModel={full.handleSelectModel}
        agentProfiles={full.agentProfiles}
        onApplyAgentProfile={full.agentProfiles?.applyProfile}
        onEditAgentProfiles={full.handleEditAgentProfiles}
        onCreateAgentProfile={profileActions.create}
        onEditAgentProfile={profileActions.edit}
        onSelectThinkingOption={full.handleSelectThinkingOption}
        optionControls={full.agentOptionControls}
        onModelSelectorOpen={onModelSelectorOpen}
        onRetryModelProvider={onRetryModelProvider}
        isRetryingModelProvider={triggerData.snapshotIsRefreshing}
        onDropdownClose={onDropdownClose}
        disabled={!triggerData.client}
        agentId={agentId}
        serverId={serverId}
        modeControl={full.modeControl}
        workflowModeControl={full.workflowModeControl}
        multitaskTaskTarget={full.multitaskTaskTarget}
        modelSelectorServerId={serverId}
        isCompactLayout={isCompactLayout}
        activeRouterId={full.activeRouterId}
        onRouterPicked={full.handleRouterPicked}
        modelPickerOpenNonce={full.modelPickerOpenNonce}
        isOpenUIChat={full.isOpenUIChat}
        isMaestroChat={full.isMaestroChat}
        maestroScope={full.maestroScope}
        supportsMaestro={full.supportsMaestro}
      />
    </>
  );
}

export const AgentControls = memo(function AgentControls({
  showToolbar,
  agentId,
  serverId,
  onDropdownClose,
  isCompactLayout,
}: AgentControlsProps) {
  const isCompactFormFactor = useIsCompactFormFactor();
  const { width: viewportWidth } = useViewportSnapshot();
  const isCompact = resolveControlsCompactMode({
    viewportWidth,
    isCompactLayout,
    isCompactFormFactor,
  });
  const agent = useSessionStore(
    useShallow((state) => selectAgentControlsSlice(state, serverId, agentId)),
  );
  const client = useSessionStore((state) => state.sessions[serverId]?.client ?? null);
  const supportsProviderSwitching = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.providerSwitching === true,
  );
  const supportsProviderSwap = useHostFeature(serverId, "agentProviderSwap");
  const supportsSnapshotTransfer = useHostFeature(serverId, "agentSnapshotTransfer");
  const hosts = useHosts();
  const [crossHostProviders, setCrossHostProviders] = useState<ProviderSelectorProvider[]>([]);
  const pendingProviderSwitch = usePendingProviderSwitch(serverId, agentId);
  const stagedRouterTarget = useStagedRouterTarget(serverId, pendingProviderSwitch);
  const { config } = useDaemonConfig(serverId);
  const rawStagedSwitch = useStagedProviderSwitch(serverId, agentId);
  const activeStagedSwitch = resolveActiveStagedSwitch(
    supportsProviderSwitching,
    rawStagedSwitch,
    agent?.provider,
  );

  const {
    entries: snapshotEntries,
    isLoading: snapshotIsLoading,
    isRefreshing: snapshotIsRefreshing,
    refresh: refreshSnapshot,
    refetchIfStale: refetchSnapshotIfStale,
  } = useProvidersSnapshot(serverId, { cwd: agent?.cwd });

  const liveProvider = activeStagedSwitch?.provider ?? agent?.provider ?? "";
  const effectiveProvider = resolveDisplayProvider(
    pendingProviderSwitch,
    liveProvider,
    stagedRouterTarget,
  );
  const snapshotSelectedEntry = useMemo(
    () => resolveProviderSnapshotEntry(snapshotEntries, effectiveProvider || undefined),
    [snapshotEntries, effectiveProvider],
  );
  const { disabledModelIdsByProvider, models } = useMemo(
    () => selectableModelsForEntry(snapshotSelectedEntry, config),
    [config, snapshotSelectedEntry],
  );
  const selectedProviderIsLoading = snapshotSelectedEntry?.status === "loading";
  const modelSelection = resolveAgentModelSelectionWithStagedSwitch({
    models,
    agent,
    activeStagedSwitch,
  });
  const thinkingOptions = useMemo<AgentControlOption[]>(
    () =>
      (modelSelection.thinkingOptions ?? []).map((option) => ({
        id: option.id,
        label: formatThinkingOptionLabel(option),
      })),
    [modelSelection.thinkingOptions],
  );

  // The agent's composer exists apart from this component; while this is mounted, prompt
  // commands go through the input the user is typing in.
  const composer = useMemo(() => agentComposer(serverId, agentId), [agentId, serverId]);
  const composerInput = useComposerInput();
  useEffect(
    () =>
      composerInput
        ? composer.attachInput({
            isLive: composerInput.isLive,
            setText: composerInput.setText,
            insertText: composerInput.insertText,
            isRevealed: composerInput.isRevealed,
            focus: composerInput.focus,
          })
        : undefined,
    [composer, composerInput],
  );

  const handleModelSelectorOpen = useCallback(() => {
    refetchSnapshotIfStale(supportsProviderSwitching ? undefined : effectiveProvider || undefined, {
      fixedProvider: !supportsProviderSwitching,
    });
    if (!supportsSnapshotTransfer) return;
    void loadCrossHostProviders({ hosts, serverId, cwd: agent?.cwd }).then(setCrossHostProviders);
  }, [
    agent?.cwd,
    effectiveProvider,
    hosts,
    refetchSnapshotIfStale,
    serverId,
    supportsProviderSwitching,
    supportsSnapshotTransfer,
  ]);

  const handleRetryModelProvider = useCallback(
    (provider: AgentProvider) => {
      void refreshSnapshot([provider]);
    },
    [refreshSnapshot],
  );

  const targetKey = buildComposerTargetKey(serverId, agentId);

  const triggerData = useMemo<AgentControlTriggerData | null>(() => {
    if (!agent) return null;
    return {
      agent,
      client,
      supportsProviderSwitching,
      supportsProviderSwap,
      supportsSnapshotTransfer,
      canSwitchProvider:
        supportsProviderSwitching || supportsProviderSwap || supportsSnapshotTransfer,
      activeStagedSwitch,
      pendingProviderSwitch,
      stagedRouterTarget,
      disabledModelIdsByProvider,
      crossHostProviders,
      displayProvider: effectiveProvider,
      displayModelId:
        resolveDisplayModelId(
          pendingProviderSwitch,
          modelSelection.activeModelId,
          stagedRouterTarget,
        ) ?? null,
      snapshotEntries,
      snapshotIsLoading,
      snapshotIsRefreshing,
      refreshSnapshot,
      refetchSnapshotIfStale,
      effectiveProvider,
      snapshotSelectedEntry,
      models,
      modelSelection,
      thinkingOptions,
      isModelLoading: snapshotIsLoading || selectedProviderIsLoading,
    };
  }, [
    activeStagedSwitch,
    agent,
    client,
    effectiveProvider,
    modelSelection,
    models,
    refetchSnapshotIfStale,
    refreshSnapshot,
    selectedProviderIsLoading,
    snapshotEntries,
    snapshotIsLoading,
    snapshotIsRefreshing,
    snapshotSelectedEntry,
    supportsProviderSwitching,
    supportsProviderSwap,
    supportsSnapshotTransfer,
    pendingProviderSwitch,
    stagedRouterTarget,
    disabledModelIdsByProvider,
    crossHostProviders,
    thinkingOptions,
  ]);

  if (!triggerData) {
    return null;
  }

  let content: React.ReactNode;
  if (!showToolbar) {
    content = (
      <AfterWorkspaceSwitch key={targetKey}>
        <CompactAgentControlsDeferredHost
          serverId={serverId}
          agentId={agentId}
          targetKey={targetKey}
          triggerData={triggerData}
          toolbar={null}
        />
      </AfterWorkspaceSwitch>
    );
  } else if (isCompact) {
    content = (
      <CompactAgentControlsToolbar
        serverId={serverId}
        agentId={agentId}
        targetKey={targetKey}
        triggerData={triggerData}
        onDropdownClose={onDropdownClose}
        onModelSelectorOpen={handleModelSelectorOpen}
        onRetryModelProvider={handleRetryModelProvider}
      />
    );
  } else {
    content = (
      <DesktopAgentControls
        serverId={serverId}
        agentId={agentId}
        targetKey={targetKey}
        triggerData={triggerData}
        onDropdownClose={onDropdownClose}
        onModelSelectorOpen={handleModelSelectorOpen}
        onRetryModelProvider={handleRetryModelProvider}
        isCompactLayout={isCompactLayout}
      />
    );
  }

  return <ComposerModelProvider value={composer}>{content}</ComposerModelProvider>;
});

export function DraftAgentControls({
  showToolbar,
  draftId,
  serverId,
  providerDefinitions,
  selectedProvider,
  modeOptions,
  selectedMode,
  onSelectMode,
  models,
  selectedModel,
  effectiveModelId,
  onSelectModel,
  isModelLoading: _isModelLoading,
  modelSelectorProviders,
  isAllModelsLoading,
  onSelectProviderAndModel,
  thinkingOptions,
  selectedThinkingOptionId,
  onSelectThinkingOption,
  onApplyAgentProfile,
  optionControls,
  options,
  onSetOption,
  onDropdownClose,
  onModelSelectorOpen,
  onRetryModelProvider,
  isRetryingModelProvider = false,
  disabled = false,
  modelSelectorServerId = null,
  isCompactLayout,
  activeRouterId,
  onRouterPicked,
  multitaskTaskTargetKey = null,
  hideWorkflowMode = false,
  selectedWorkflowMode,
  onSelectWorkflowMode,
  context = "draft",
  metadata,
  onSetMetadata,
}: DraftAgentControlsProps & { draftId: string; serverId: string; showToolbar: boolean }) {
  const mappedThinkingOptions = useMemo<AgentControlOption[]>(() => {
    return toThinkingControlOptions(thinkingOptions);
  }, [thinkingOptions]);

  const effectiveSelectedThinkingOption = selectedThinkingOptionId || mappedThinkingOptions[0]?.id;

  const modelOptions = useMemo<AgentControlOption[]>(
    () =>
      models.map((model) => ({
        id: model.id,
        label: model.label,
      })),
    [models],
  );

  // The draft form is the one surface that can switch provider, so every profile
  // the host can actually run is offered here.
  const profileProviders = useMemo(
    () => modelSelectorProviders.map((entry) => entry.id),
    [modelSelectorProviders],
  );
  const profileTarget = useMemo<AgentProfileApplyTarget>(
    () => ({
      kind: "draft",
      controls: {
        applyProfile: onApplyAgentProfile,
      },
    }),
    [onApplyAgentProfile],
  );
  const agentProfiles = useAgentProfilePicker({
    serverId: modelSelectorServerId,
    availableProviders: profileProviders,
    target: profileTarget,
  });
  const handleEditAgentProfiles = useEditAgentProfilesNavigation(
    modelSelectorServerId,
    agentProfiles !== null,
  );
  const profileEditor = useAgentProfileEditor(
    modelSelectorServerId,
    buildComposerTargetKey(modelSelectorServerId ?? serverId, draftId),
  );
  const profileActions = resolveAgentProfileEditorActions(agentProfiles !== null, profileEditor);

  const workflowModeSource = useAppSettings().settings.workflowModeSource;
  const supportsWorkflowModes = useHostFeature(modelSelectorServerId, "workflowModes");
  const usesPaseoWorkflowModes = workflowModeSource === "paseo" && supportsWorkflowModes;
  const modeControl = useMemo<AgentModeControlValue | null>(
    () =>
      !usesPaseoWorkflowModes && !hideWorkflowMode && selectedProvider && modeOptions.length > 0
        ? {
            provider: selectedProvider,
            providerDefinitions,
            modeOptions,
            selectedModeId: selectedMode,
            onSelectMode,
            disabled,
          }
        : null,
    [
      usesPaseoWorkflowModes,
      hideWorkflowMode,
      selectedProvider,
      providerDefinitions,
      modeOptions,
      selectedMode,
      onSelectMode,
      disabled,
    ],
  );
  const workflowModeControl = useMemo<WorkflowModeControlValue | null>(
    () =>
      usesPaseoWorkflowModes && !hideWorkflowMode
        ? {
            selectedWorkflowModeId: selectedWorkflowMode,
            onSelectWorkflowMode,
            disabled,
          }
        : null,
    [
      selectedWorkflowMode,
      onSelectWorkflowMode,
      disabled,
      usesPaseoWorkflowModes,
      hideWorkflowMode,
    ],
  );
  const draftTaskTarget = useDraftMultitaskTaskTarget(multitaskTaskTargetKey);
  const multitaskTaskTarget = useMemo(
    () =>
      workflowModeControl && selectedWorkflowMode === "multitask"
        ? {
            serverId: modelSelectorServerId,
            providers: modelSelectorProviders,
            disabled,
            target: draftTaskTarget.target,
            onChange: draftTaskTarget.onChange,
          }
        : null,
    [
      disabled,
      draftTaskTarget.onChange,
      draftTaskTarget.target,
      modelSelectorProviders,
      modelSelectorServerId,
      selectedWorkflowMode,
      workflowModeControl,
    ],
  );

  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const isLocked = useCallback(() => disabledRef.current, []);
  const composerAgent = useMemo(
    () =>
      draftComposerAgent({
        context,
        disabled,
        isLocked,
        selectedProvider,
        selectedModel,
        selectedMode,
        thinking: effectiveSelectedThinkingOption ?? null,
        options,
        metadata,
        onSelectProviderAndModel,
        onSelectModel,
        onSelectMode,
        onSelectThinkingOption,
        onSetOption,
        onSetMetadata,
      }),
    [
      context,
      disabled,
      isLocked,
      effectiveSelectedThinkingOption,
      metadata,
      onSelectMode,
      onSelectModel,
      onSelectProviderAndModel,
      onSelectThinkingOption,
      onSetMetadata,
      onSetOption,
      options,
      selectedMode,
      selectedModel,
      selectedProvider,
    ],
  );

  const composerInput = useComposerInput();
  const composerModel = useMemo(
    () =>
      composerInput
        ? composerModelFromHalves({ agent: composerAgent, input: composerInput })
        : null,
    [composerAgent, composerInput],
  );

  const commandCenterControls = useMemo<AgentControlCommandCenterSource>(
    () => ({
      serverId,
      ownerKey: draftId,
      provider: selectedProvider,
      providerDefinitions,
      profiles: agentProfiles,
      models: {
        providers: modelSelectorProviders,
        selectedProvider,
        selectedModelId: effectiveModelId,
        select: (provider, modelId) => {
          onSelectProviderAndModel(provider, modelId);
        },
      },
      thinking: {
        options: thinkingOptions,
        selectedId: selectedThinkingOptionId,
        select: onSelectThinkingOption,
      },
      modes: toCommandCenterModes(modeControl),
      optionControls: optionControls ?? null,
    }),
    [
      serverId,
      draftId,
      selectedProvider,
      providerDefinitions,
      agentProfiles,
      modelSelectorProviders,
      effectiveModelId,
      onSelectProviderAndModel,
      thinkingOptions,
      selectedThinkingOptionId,
      onSelectThinkingOption,
      modeControl,
      optionControls,
    ],
  );

  return (
    <ComposerAgentProvider value={composerAgent}>
      <ComposerModelProvider value={composerModel}>
        <AfterWorkspaceSwitch key={draftId}>
          <AgentControlCommandCenterRegistration
            sourceId={`draft:${serverId}:${draftId}`}
            enabled={!disabled}
            controls={commandCenterControls}
          />
        </AfterWorkspaceSwitch>
        {showToolbar ? (
          <>
            {profileEditor.element}
            <ControlledAgentControls
              targetKey={draftId}
              provider={selectedProvider ?? ""}
              modelSelectorProviders={modelSelectorProviders}
              modelOptions={modelOptions}
              selectedModelId={selectedModel}
              onSelectModel={onSelectModel}
              onSelectProviderAndModel={onSelectProviderAndModel}
              isModelLoading={isAllModelsLoading}
              agentProfiles={agentProfiles}
              onApplyAgentProfile={agentProfiles?.applyProfile}
              onEditAgentProfiles={handleEditAgentProfiles}
              onCreateAgentProfile={profileActions.create}
              onEditAgentProfile={profileActions.edit}
              thinkingOptions={mappedThinkingOptions.length > 0 ? mappedThinkingOptions : undefined}
              selectedThinkingOptionId={effectiveSelectedThinkingOption}
              onSelectThinkingOption={onSelectThinkingOption}
              optionControls={optionControls}
              onDropdownClose={onDropdownClose}
              onModelSelectorOpen={onModelSelectorOpen}
              onRetryModelProvider={onRetryModelProvider}
              isRetryingModelProvider={isRetryingModelProvider}
              disabled={disabled}
              modeControl={modeControl}
              workflowModeControl={workflowModeControl}
              multitaskTaskTarget={multitaskTaskTarget}
              modelSelectorServerId={modelSelectorServerId}
              isCompactLayout={isCompactLayout}
              activeRouterId={activeRouterId}
              onRouterPicked={onRouterPicked}
            />
          </>
        ) : null}
      </ComposerModelProvider>
    </ComposerAgentProvider>
  );
}

const agentControlsToolbarDataSet = { agentControlsToolbar: "true" };

const styles = StyleSheet.create((theme) => ({
  container: {
    minWidth: 0,
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: TOOLBAR_CONTROL_GAP,
    // Clips pickers that run out of room.
    overflow: "hidden",
  },
  modelControl: {
    minWidth: 0,
    flexShrink: 1,
  },
  modeIconBadge: {
    ...toolbarSlot(),
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 0,
    flexShrink: 0,
    backgroundColor: "transparent",
    borderRadius: theme.borderRadius.full,
  },
  modeControlsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: TOOLBAR_CONTROL_GAP,
    flexShrink: 0,
  },
}));
