import type {
  AgentMode,
  AgentModelDefinition,
  AgentProvider,
  ProviderSnapshotEntry,
} from "@getpaseo/protocol/agent-types";
import type { AgentProviderDefinition } from "@getpaseo/protocol/provider-manifest";
import type { DraftCommandTarget } from "@/agent-commands";
import { i18n } from "@/i18n/i18next";
import { compareMatchScores, scoreTextFields } from "@getpaseo/protocol/search/text-match";
import {
  omitDisabledModels,
  type DisabledModelIdsByProvider,
} from "@getpaseo/protocol/disabled-models";
import { filterSelectableModels } from "./model-catalog";
import { resolveModelPriceTier, type PriceTier } from "@/model-pricing/tier";

export interface ProviderSelectionModelRow {
  /**
   * Row identity — `provider:modelId`. Used as the React key and as the row's
   * stable handle across list rebuilds. The name is historical; it has nothing
   * to do with the removed favourites feature.
   */
  favoriteKey: string;
  provider: string;
  serverId?: string | null;
  providerLabel: string;
  modelId: string;
  modelLabel: string;
  description?: string;
  isDefault?: boolean;
  /** Null when neither the catalog nor the model name publishes a rate. */
  priceTier: PriceTier | null;
  /** A previous release, folded behind the current models. */
  legacy?: boolean;
}

function buildModelRowKey(provider: string, modelId: string, serverId?: string | null): string {
  const normalizedServerId = serverId?.trim();
  return normalizedServerId
    ? `${normalizedServerId}:${provider}:${modelId}`
    : `${provider}:${modelId}`;
}

export type ProviderModelSelection =
  | { kind: "models"; rows: ProviderSelectionModelRow[] }
  | { kind: "loading" }
  | { kind: "error"; message: string };

export interface ProviderSelectorProvider {
  id: string;
  label: string;
  serverId?: string | null;
  modelSelection: ProviderModelSelection;
  /** User-picked model IDs, in display order. Absent means the user picked none. */
  shownModels?: readonly string[];
}

export interface ProviderSelectionState {
  provider: AgentProvider | null;
  modelId: string;
  modeId: string;
  thinkingOptionId: string;
  availableModels: AgentModelDefinition[];
  modeOptions: AgentMode[];
}

export interface ProviderSelectionReadiness {
  ok: boolean;
  reason?: string;
}

function buildModelRows(
  provider: string,
  providerLabel: string,
  models: AgentModelDefinition[],
  serverId?: string | null,
): ProviderSelectionModelRow[] {
  return models.map((model) => ({
    favoriteKey: buildModelRowKey(provider, model.id, serverId),
    provider,
    providerLabel,
    modelId: model.id,
    modelLabel: model.label,
    description: model.description ?? model.id,
    isDefault: model.isDefault,
    priceTier: resolveModelPriceTier({
      id: model.id,
      label: model.label,
      metadata: model.metadata,
    }),
    serverId,
    ...(model.legacy ? { legacy: true } : {}),
  }));
}

function buildSyntheticDefaultRow(
  provider: string,
  providerLabel: string,
  serverId?: string | null,
): ProviderSelectionModelRow {
  return {
    favoriteKey: buildModelRowKey(provider, "", serverId),
    provider,
    providerLabel,
    modelId: "",
    modelLabel: i18n.t("providerSelection.defaultModel"),
    description: undefined,
    isDefault: true,
    priceTier: null,
    serverId,
  };
}

function buildModelSelection(
  provider: string,
  providerLabel: string,
  models: AgentModelDefinition[] | null,
  serverId?: string | null,
  disabledIds?: readonly string[],
): ProviderModelSelection {
  if (models === null) {
    return { kind: "loading" };
  }
  const selectableModels = omitDisabledModels(filterSelectableModels(models), disabledIds) ?? [];
  if (selectableModels.length === 0) {
    return { kind: "models", rows: [buildSyntheticDefaultRow(provider, providerLabel, serverId)] };
  }
  return {
    kind: "models",
    rows: buildModelRows(provider, providerLabel, selectableModels, serverId),
  };
}

function buildEntryModelSelection(
  entry: ProviderSnapshotEntry,
  label: string,
  isConnected: boolean,
  serverId?: string | null,
  disabledIds?: readonly string[],
): ProviderModelSelection {
  if ((entry.models?.length ?? 0) > 0) {
    return buildModelSelection(entry.provider, label, entry.models ?? null, serverId, disabledIds);
  }
  if (entry.status === "ready") {
    return buildModelSelection(entry.provider, label, entry.models ?? null, serverId, disabledIds);
  }
  if (entry.status === "loading") {
    return isConnected
      ? { kind: "loading" }
      : { kind: "error", message: i18n.t("providerSelection.readiness.hostDisconnected") };
  }
  return {
    kind: "error",
    message:
      entry.error ??
      (entry.status === "unavailable"
        ? i18n.t("providerSelection.unavailable")
        : i18n.t("providerSelection.unknownError")),
  };
}

export function buildProviderSelectorProviders(input: {
  providerDefinitions: AgentProviderDefinition[];
  modelsByProvider: Map<string, AgentModelDefinition[]>;
  serverId?: string | null;
  disabledModelIdsByProvider?: DisabledModelIdsByProvider;
}): ProviderSelectorProvider[] {
  return input.providerDefinitions.map((definition) => ({
    id: definition.id,
    label: definition.label,
    serverId: input.serverId,
    modelSelection: buildModelSelection(
      definition.id,
      definition.label,
      input.modelsByProvider.has(definition.id)
        ? (input.modelsByProvider.get(definition.id) ?? [])
        : null,
      input.serverId,
      input.disabledModelIdsByProvider?.[definition.id],
    ),
  }));
}

/** One provider in a selector, whatever its state. */
export function buildSelectorProvider(
  entry: ProviderSnapshotEntry,
  isConnected = true,
): ProviderSelectorProvider {
  const label = entry.label ?? entry.provider;
  return {
    id: entry.provider,
    label,
    modelSelection: buildEntryModelSelection(entry, label, isConnected),
    ...(entry.shownModels ? { shownModels: entry.shownModels } : {}),
  };
}

/**
 * The providers a user can pick a model from: enabled, and installed or still being probed. The
 * provider of the picker's current choice stays whatever its state, so the selector still names
 * it. Every picker says what that choice is, or `null` for none, so none can forget it.
 */
export function buildSelectableProviderSelectorProviders(
  entries: ProviderSnapshotEntry[] | undefined,
  options: {
    isConnected?: boolean;
    selectedProvider?: string | null;
    serverId?: string | null;
    disabledModelIdsByProvider?: DisabledModelIdsByProvider;
  },
): ProviderSelectorProvider[] {
  const { isConnected = true, selectedProvider, serverId, disabledModelIdsByProvider } = options;
  return (entries ?? [])
    .filter(
      (entry) =>
        entry.provider === selectedProvider || (entry.enabled && entry.status !== "unavailable"),
    )
    .map((entry) => {
      const label = entry.label ?? entry.provider;
      return {
        id: entry.provider,
        label,
        serverId,
        modelSelection: buildEntryModelSelection(
          entry,
          label,
          isConnected,
          serverId,
          disabledModelIdsByProvider?.[entry.provider],
        ),
      };
    });
}

export function getProviderModelRows(
  provider: ProviderSelectorProvider,
): ProviderSelectionModelRow[] {
  return provider.modelSelection.kind === "models" ? provider.modelSelection.rows : [];
}

export function getAllProviderModelRows(
  providers: ProviderSelectorProvider[],
): ProviderSelectionModelRow[] {
  return providers.flatMap(getProviderModelRows);
}

export function resolveSelectedModelLabel(input: {
  providers: ProviderSelectorProvider[];
  selectedProvider: string;
  selectedModel: string;
  isLoading: boolean;
}): string {
  const selectedProvider = input.selectedProvider.trim();
  const selectedModel = input.selectedModel.trim();
  if (!selectedProvider) {
    return input.isLoading
      ? i18n.t("providerSelection.loading")
      : i18n.t("providerSelection.selectModel");
  }

  const provider = input.providers.find((entry) => entry.id === selectedProvider);
  if (!provider) {
    if (selectedModel) {
      return selectedModel;
    }
    return input.isLoading
      ? i18n.t("providerSelection.loading")
      : i18n.t("providerSelection.selectModel");
  }
  if (provider.modelSelection.kind === "loading") {
    if (selectedModel) {
      return selectedModel;
    }
    return i18n.t("providerSelection.loading");
  }
  if (provider.modelSelection.kind === "error") {
    return i18n.t("providerSelection.error");
  }
  if (provider.modelSelection.kind !== "models") {
    return i18n.t("providerSelection.selectModel");
  }

  const model = provider.modelSelection.rows.find((entry) => entry.modelId === selectedModel);
  if (!model && selectedModel) {
    return selectedModel;
  }
  const defaultModel = provider.modelSelection.rows.find((row) => row.isDefault);
  return (
    model?.modelLabel ??
    defaultModel?.modelLabel ??
    provider.modelSelection.rows[0]?.modelLabel ??
    i18n.t("providerSelection.selectModel")
  );
}

/**
 * Resolves the selected model label from the active provider snapshot entry alone, without
 * building selector rows for every other enabled provider.
 */
export function resolveSingleProviderSelectedModelLabel(input: {
  entry: ProviderSnapshotEntry | null | undefined;
  selectedProvider: string;
  selectedModel: string;
  isLoading: boolean;
  isConnected?: boolean;
}): string {
  const providers = input.entry ? [buildSelectorProvider(input.entry, input.isConnected)] : [];
  return resolveSelectedModelLabel({
    providers,
    selectedProvider: input.selectedProvider,
    selectedModel: input.selectedModel,
    isLoading: input.isLoading,
  });
}

export function buildSelectedTriggerLabel(modelLabel: string): string {
  return modelLabel;
}

/**
 * Cross-provider result rows need the provider named up front: the same model
 * label ships on several providers at once.
 */
export function buildProviderQualifiedDescription(row: ProviderSelectionModelRow): string {
  return row.description ? `${row.providerLabel} · ${row.description}` : row.providerLabel;
}

export function matchesModelSearch(
  row: ProviderSelectionModelRow,
  normalizedQuery: string,
): boolean {
  return scoreModelRow(row, normalizedQuery) !== null;
}

function getModelRowSearchFields(row: ProviderSelectionModelRow): string[] {
  return [row.modelLabel, row.modelId, row.providerLabel, row.description ?? ""];
}

export function scoreModelRow(row: ProviderSelectionModelRow, normalizedQuery: string) {
  return scoreTextFields(normalizedQuery, getModelRowSearchFields(row));
}

export function filterAndRankModelRows(
  rows: ProviderSelectionModelRow[],
  normalizedQuery: string,
): ProviderSelectionModelRow[] {
  if (!normalizedQuery) return rows;
  const scored = rows
    .map((row) => ({ row, score: scoreModelRow(row, normalizedQuery) }))
    .filter(
      (
        entry,
      ): entry is { row: ProviderSelectionModelRow; score: NonNullable<typeof entry.score> } =>
        Boolean(entry.score),
    );

  scored.sort((a, b) => {
    const cmp = compareMatchScores(a.score, b.score);
    if (cmp !== 0) return cmp;
    return a.row.modelLabel.localeCompare(b.row.modelLabel);
  });

  return scored.map((entry) => entry.row);
}

export function resolveEffectiveComposerModelId(selection: ProviderSelectionState): string {
  const selectedModelId = selection.modelId.trim();
  if (selectedModelId) {
    return selectedModelId;
  }
  return (
    selection.availableModels.find((model) => model.isDefault)?.id ??
    selection.availableModels[0]?.id ??
    ""
  );
}

// The mode picker shows the first offered mode when the selected one isn't
// offered (e.g. a remembered mode the provider no longer advertises), so the
// submitted mode must match that display. A provider with no modes gets none.
// While the provider is still loading its modes aren't known yet, so the
// selected mode is kept.
export function resolveEffectiveComposerModeId(
  selection: ProviderSelectionState,
  isModelLoading: boolean,
): string {
  const selectedModeId = selection.modeId.trim();
  if (isModelLoading) {
    return selectedModeId;
  }
  const modeIds = selection.modeOptions.map((mode) => mode.id);
  return modeIds.includes(selectedModeId) ? selectedModeId : (modeIds[0] ?? "");
}

export function resolveEffectiveComposerThinkingOptionId(
  selection: ProviderSelectionState,
  effectiveModelId: string,
): string {
  const selectedThinkingOptionId = selection.thinkingOptionId.trim();
  if (selectedThinkingOptionId) {
    return selectedThinkingOptionId;
  }

  const selectedModelDefinition =
    selection.availableModels.find((model) => model.id === effectiveModelId) ?? null;
  return selectedModelDefinition?.defaultThinkingOptionId ?? "";
}

export function buildDraftCommandTarget(input: {
  selection: ProviderSelectionState;
  cwd: string;
  effectiveModelId: string;
  effectiveThinkingOptionId: string;
  providerOptions?: Record<string, unknown>;
}): DraftCommandTarget {
  const cwd = input.cwd.trim();
  if (!cwd) {
    return { status: "needs-project" };
  }
  if (!input.selection.provider) {
    return { status: "needs-provider" };
  }

  const config = {
    provider: input.selection.provider,
    cwd,
    ...(input.selection.modeOptions.length > 0 && input.selection.modeId !== ""
      ? { modeId: input.selection.modeId }
      : {}),
    ...(input.effectiveModelId ? { model: input.effectiveModelId } : {}),
    ...(input.effectiveThinkingOptionId
      ? { thinkingOptionId: input.effectiveThinkingOptionId }
      : {}),
    ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
  };
  return { status: "ready", config };
}

export function resolveSubmissionReadiness(input: {
  text: string;
  allowsEmptyAutoSubmit: boolean;
  providerCount: number;
  selection: {
    provider: AgentProvider | string | null;
    modelId: string;
    availableModels: readonly unknown[];
    isModelLoading: boolean;
  };
  autoSubmitConfig: { provider: string; model: string | null } | null;
  workspaceDirectory: string | null;
  isConnected: boolean;
}): ProviderSelectionReadiness {
  if (!input.allowsEmptyAutoSubmit && !input.text.trim()) {
    return { ok: false, reason: i18n.t("providerSelection.readiness.initialPromptRequired") };
  }
  if (!input.isConnected) {
    return { ok: false, reason: i18n.t("providerSelection.readiness.hostDisconnected") };
  }
  if (input.providerCount === 0) {
    return { ok: false, reason: i18n.t("providerSelection.readiness.noProviders") };
  }
  if (!(input.autoSubmitConfig?.provider ?? input.selection.provider)) {
    return { ok: false, reason: i18n.t("providerSelection.selectModel") };
  }
  if (input.selection.isModelLoading) {
    return { ok: false, reason: i18n.t("providerSelection.readiness.modelDefaultsLoading") };
  }
  const hasSelectedModel = Boolean(input.autoSubmitConfig?.model ?? input.selection.modelId);
  if (!hasSelectedModel && input.selection.availableModels.length > 0) {
    return { ok: false, reason: i18n.t("providerSelection.readiness.noModelAvailable") };
  }
  if (!input.workspaceDirectory) {
    return { ok: false, reason: i18n.t("providerSelection.readiness.workspaceDirectoryNotFound") };
  }
  return { ok: true };
}
