import {
  filterAndRankModelRows,
  getAllProviderModelRows,
  type ProviderSelectionModelRow,
  type ProviderSelectorProvider,
} from "@/provider-selection/provider-selection";

export type ModelBrowserView =
  | { kind: "all" }
  | { kind: "routers" }
  | { kind: "provider"; providerId: string; providerLabel: string; serverId?: string | null };

export function resolveModelBrowserScrolling({
  isNative,
  isCompact,
}: {
  isNative: boolean;
  isCompact: boolean;
}): "sheet" | "independent" {
  return isNative && isCompact ? "sheet" : "independent";
}

/** A profile's model reference; used to match profiles back to model rows. */
export interface ModelProfileRef {
  provider: string;
  modelId: string;
}

/**
 * Groups profiles by `provider:modelId`, skipping profiles that name no model.
 * Pure so the model browser can test it apart from the component tree.
 */
export function groupProfilesByProviderModel<T extends ModelProfileRef>(
  refs: readonly T[],
): Map<string, T[]> {
  const lookup = new Map<string, T[]>();
  for (const ref of refs) {
    const modelId = ref.modelId.trim();
    if (!modelId) {
      continue;
    }
    const key = `${ref.provider}:${modelId}`;
    const existing = lookup.get(key);
    if (existing) {
      existing.push(ref);
    } else {
      lookup.set(key, [ref]);
    }
  }
  return lookup;
}

/** A router the general search can offer in place of the models it hides. */
export interface ModelBrowserRouterRow {
  id: string;
  name: string;
  description: string;
  hidesModelsInSearch?: boolean;
}

/** What the root view shows: the provider drill-down, or ranked cross-provider results. */
export type ModelBrowserAllView<T extends ModelBrowserRouterRow = ModelBrowserRouterRow> =
  | { kind: "browse" }
  | { kind: "searchResults"; rows: ProviderSelectionModelRow[]; routers: T[] }
  | { kind: "noSearchMatches" };

function routerMatchesSearch(row: ModelBrowserRouterRow, normalizedQuery: string): boolean {
  if (!normalizedQuery) return row.hidesModelsInSearch === true;
  return `${row.name} ${row.description}`.toLowerCase().includes(normalizedQuery);
}

export function resolveModelBrowserAllView<T extends ModelBrowserRouterRow>({
  providers,
  normalizedQuery,
  isSearchFocused,
  hiddenSearchKeys,
  routerRows = [],
  selectedProvider,
  selectedModel,
}: {
  providers: ProviderSelectorProvider[];
  normalizedQuery: string;
  isSearchFocused: boolean;
  /** `provider::model` keys routers keep out of the cross-provider list. */
  hiddenSearchKeys?: ReadonlySet<string>;
  routerRows?: readonly T[];
  selectedProvider?: string;
  selectedModel?: string;
}): ModelBrowserAllView<T> {
  if (!normalizedQuery && !isSearchFocused) {
    return { kind: "browse" };
  }
  const routers = routerRows.filter((row) => routerMatchesSearch(row, normalizedQuery));
  const allRows = getAllProviderModelRows(providers).filter((row) => {
    if (!hiddenSearchKeys?.has(`${row.provider}::${row.modelId}`)) return true;
    return row.provider === selectedProvider && row.modelId === selectedModel;
  });
  const rows = normalizedQuery ? filterAndRankModelRows(allRows, normalizedQuery) : allRows;
  if (rows.length === 0 && routers.length === 0) {
    return { kind: "noSearchMatches" };
  }
  return { kind: "searchResults", rows, routers };
}

/** Where the picker lands when it opens. A sole provider skips the redundant root view. */
export function resolveInitialModelBrowserView({
  providers,
  selectedProvider,
  selectedModel,
  hasProfiles,
}: {
  providers: ProviderSelectorProvider[];
  selectedProvider: string;
  selectedModel: string;
  hasProfiles: boolean;
}): ModelBrowserView {
  const singleProvider = providers.length === 1 ? providers[0] : undefined;
  if (singleProvider) {
    return {
      kind: "provider",
      providerId: singleProvider.id,
      providerLabel: singleProvider.label,
    };
  }

  if (hasProfiles) {
    return { kind: "all" };
  }

  if (selectedProvider.length > 0 && selectedModel.length > 0) {
    const provider = providers.find((entry) => entry.id === selectedProvider);
    if (provider) {
      return { kind: "provider", providerId: provider.id, providerLabel: provider.label };
    }
  }

  return { kind: "all" };
}
