import type { FetchRecentProviderSessionEntry } from "@getpaseo/client/internal/daemon-client";
import type { AgentProvider } from "@getpaseo/protocol/agent-types";
import {
  isSameWorkspacePath,
  isWindowsPath,
  normalizeWorkspacePath,
} from "@/utils/workspace-identity";
import { i18n } from "@/i18n/i18next";

export const PER_PROVIDER_LIMIT = 15;
export const ALL_FILTER_VALUE = "__all__";

/**
 * Paging grows the per-provider limit instead of carrying an offset. The daemon
 * ranks the whole candidate set on every request, so an offset into a previous
 * ranking would drift as sessions move; refetching a larger page cannot. 200 is
 * the protocol ceiling on `limit`.
 */
const PAGE_LIMITS: readonly number[] = [PER_PROVIDER_LIMIT, 45, 90, 200];

export function nextPageLimit(limit: number): number {
  return PAGE_LIMITS.find((candidate) => candidate > limit) ?? limit;
}

/** The page Load more grew this limit from, or null for the first page. */
export function previousPageLimit(limit: number): number | null {
  return PAGE_LIMITS.findLast((candidate) => candidate < limit) ?? null;
}

export function requiresImportSessionsHostUpgrade(input: {
  supportsSnapshot: boolean;
  workspaceId?: string | null;
  supportsWorkspaceTarget: boolean;
}): boolean {
  return !input.supportsSnapshot || (Boolean(input.workspaceId) && !input.supportsWorkspaceTarget);
}

interface SessionsResponse {
  entries: FetchRecentProviderSessionEntry[];
  filteredAlreadyImportedCount?: number;
  providerErrors?: Array<{ provider: string; message: string }>;
}

export interface SessionsListing {
  response: SessionsResponse | undefined;
  requestError: string | null;
}

export interface SessionsQueryResult {
  data: SessionsListing | undefined;
  isFetching?: boolean;
  isError: boolean;
  isLoading: boolean;
  isPending: boolean;
  isPlaceholderData?: boolean;
}

export function resolveProvidersToFetch(
  supportsSnapshot: boolean,
  snapshotEntries: ReadonlyArray<{ provider: string; enabled?: boolean }> | undefined,
): AgentProvider[] | null {
  // COMPAT(providersSnapshot): the import-recent-sessions feature ships alongside
  // providersSnapshot (v0.1.48, 2026-04-05). Daemons older than that lack both —
  // we render an "update host" empty state instead of degrading. Drop this gate
  // when the supported daemon floor is >= v0.1.48 (target: 2026-10-05).
  if (!supportsSnapshot) return null;
  if (!snapshotEntries) return null;
  return snapshotEntries.filter((entry) => entry.enabled !== false).map((entry) => entry.provider);
}

export function buildProviderLabelMap(
  snapshotEntries: ReadonlyArray<{ provider: string; label?: string }> | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  if (!snapshotEntries) return map;
  for (const entry of snapshotEntries) {
    if (entry.label) {
      map.set(entry.provider, entry.label);
    }
  }
  return map;
}

export function aggregateSessionEntries(
  queries: ReadonlyArray<SessionsQueryResult>,
): FetchRecentProviderSessionEntry[] {
  const seen = new Set<string>();
  const collected: FetchRecentProviderSessionEntry[] = [];
  for (const query of queries) {
    if (!query.data?.response) continue;
    for (const entry of query.data.response.entries) {
      const key = `${entry.providerId}:${entry.providerHandleId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push(entry);
    }
  }
  collected.sort(
    (a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime(),
  );
  return collected;
}

export function sumFilteredAlreadyImportedCount(
  queries: ReadonlyArray<SessionsQueryResult>,
): number {
  let total = 0;
  for (const query of queries) {
    total += query.data?.response?.filteredAlreadyImportedCount ?? 0;
  }
  return total;
}

/**
 * A provider that returned a full page may have more behind it. The daemon
 * slices to `limit` after dropping already-imported sessions, so a short page is
 * the end of that provider's list. Placeholder rows belong to the previous page,
 * so the button holds its place instead of blinking out while the next loads.
 */
export function hasMoreSessions(
  queries: ReadonlyArray<SessionsQueryResult>,
  limit: number,
): boolean {
  if (nextPageLimit(limit) === limit) return false;
  return queries.some((entryQuery) => {
    const count = entryQuery.data?.response?.entries.length ?? 0;
    return entryQuery.isPlaceholderData ? count > 0 : count >= limit;
  });
}

export interface ProviderErrorRow {
  provider: string;
  label: string;
  message: string | null;
  retrying: boolean;
}

/**
 * One row per provider that could not be listed, whether the request itself
 * failed or the daemon reported the provider as failed in an otherwise good
 * response. Both mean the same thing to the user, and both retry the same way.
 */
export function collectProviderErrorRows(
  providersToFetch: AgentProvider[] | null,
  queries: ReadonlyArray<SessionsQueryResult>,
  providerLabelById: ReadonlyMap<string, string>,
): ProviderErrorRow[] {
  if (providersToFetch === null) return [];
  const rows: ProviderErrorRow[] = [];
  for (let index = 0; index < providersToFetch.length; index++) {
    const query = queries[index];
    const provider = providersToFetch[index];
    if (!query || provider === undefined) continue;
    const failure = query.data?.response?.providerErrors?.find(
      (error) => error.provider === provider,
    );
    const failureMessage = query.data?.requestError ?? failure?.message;
    if (failureMessage === undefined) continue;
    const message = failureMessage.trim() || null;
    rows.push({
      provider,
      label: providerLabelById.get(provider) ?? provider,
      message,
      retrying: query.isFetching === true,
    });
  }
  return rows;
}

export interface DirectoryProject {
  rootPath: string;
  name: string;
}

export interface DirectoryLabel {
  /** The owning project's name, or the whole path when no project owns it. */
  name: string;
  /**
   * The directory's path under its project root, absent at the root itself.
   * Worktrees of one project all resolve to the same name, so without this the
   * sheet would show several identical headings.
   */
  detail?: string;
}

function withoutTrailingSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/** The project's name when the app knows the directory, else the directory itself. */
export function resolveDirectoryLabel(
  directory: string,
  projects: ReadonlyArray<DirectoryProject>,
): DirectoryLabel {
  const windows = isWindowsPath(directory);
  const labelPath = (path: string) => {
    if (!windows) return withoutTrailingSlash(path);
    // Collapse internal separators but preserve the leading // of UNC paths.
    const normalized = normalizeWorkspacePath(path) ?? path;
    return withoutTrailingSlash(normalized.replace(/([^/])\/{2,}/g, "$1/"));
  };
  const normalized = labelPath(directory);
  let bestRoot: string | null = null;
  let bestName: string | null = null;
  for (const project of projects) {
    if (windows && !isWindowsPath(project.rootPath)) continue;
    const root = labelPath(project.rootPath);
    if (!root) continue;
    if (bestRoot !== null && root.length <= bestRoot.length) continue;
    if (normalized.length < root.length) continue;
    if (normalized.length > root.length && normalized[root.length] !== "/") continue;
    // Check the boundary before case conversion, which can change string length.
    const prefix = normalized.slice(0, root.length);
    if (windows ? prefix.toLowerCase() !== root.toLowerCase() : prefix !== root) continue;
    bestRoot = root;
    bestName = project.name;
  }
  if (bestRoot === null || bestName === null) {
    return { name: withoutTrailingSlash(directory) };
  }
  const relative = normalized.slice(bestRoot.length + 1);
  return relative ? { name: bestName, detail: relative } : { name: bestName };
}

/** The one-line form a row shows under its prompt preview. */
export function formatDirectoryLabel(label: DirectoryLabel): string {
  return label.detail ? `${label.name} · ${label.detail}` : label.name;
}

export interface ImportTarget {
  /**
   * Omitted unless the row's directory is the scoped workspace's own: the daemon
   * rejects an import whose cwd does not match the requested workspace.
   */
  workspaceId?: string;
  /** The host creates a fresh workspace for the row's directory. */
  newWorkspace?: true;
  /**
   * The agent lands in a workspace other than the one the sheet was opened from,
   * so the caller has to open that workspace instead of adding a tab here.
   */
  crossWorkspace: boolean;
}

export function resolveImportTarget(input: {
  entryCwd: string;
  /** The directory the sheet was opened for, absent when it was opened host-wide. */
  workspaceCwd?: string | null;
  workspaceId?: string | null;
  /** The listed rows came from a fetch scoped to `workspaceCwd`. */
  isScopedListing: boolean;
  /** The sheet was opened to create a workspace, so every import gets its own. */
  newWorkspace?: boolean;
}): ImportTarget {
  if (input.newWorkspace) {
    return { newWorkspace: true, crossWorkspace: true };
  }
  if (!input.workspaceId || !input.workspaceCwd) {
    return { crossWorkspace: true };
  }
  // A scoped listing only holds rows the daemon already matched to this
  // workspace's directory with realpaths resolved, which the client cannot do.
  // "Show all" drops that guarantee, so each row is compared by path instead.
  const belongsToWorkspace =
    input.isScopedListing || isSameWorkspacePath(input.entryCwd, input.workspaceCwd);
  return belongsToWorkspace
    ? { workspaceId: input.workspaceId, crossWorkspace: false }
    : { crossWorkspace: true };
}

export function getSessionTitle(entry: FetchRecentProviderSessionEntry): string {
  const title = entry.title?.trim();
  if (title) {
    return title;
  }
  const firstPromptPreview = entry.firstPromptPreview?.trim();
  if (firstPromptPreview) {
    return firstPromptPreview;
  }
  return i18n.t("importSession.preview.untitledSession");
}

export function getPromptPreview(entry: FetchRecentProviderSessionEntry): string {
  return (
    entry.lastPromptPreview?.trim() ||
    entry.firstPromptPreview?.trim() ||
    i18n.t("importSession.preview.noPrompt")
  );
}

/** Provider id used by both Cursor ACP sessions and imported Cursor IDE chats. */
export const CURSOR_PROVIDER_ID = "cursor";

export interface CursorImportEntryData {
  composerId: string;
  title: string | null;
  cwd: string | null;
  subtitle: string | null;
  createdAt: string;
  lastUpdatedAt: string;
  model: string | null;
  isSubagent: boolean;
  subagentTypeName: string | null;
  importedAgentId: string | null;
}

/**
 * One list holds both importable provider sessions and Cursor IDE chats. They
 * differ in origin, not in what the user does with them: search, view, import.
 */
export type ImportSessionEntry =
  | { kind: "provider"; entry: FetchRecentProviderSessionEntry }
  | { kind: "cursor"; chat: CursorImportEntryData };

export function getImportEntryKey(row: ImportSessionEntry): string {
  return row.kind === "provider"
    ? `${row.entry.providerId}:${row.entry.providerHandleId}`
    : `cursor:${row.chat.composerId}`;
}

export function getImportEntryProviderId(row: ImportSessionEntry): string {
  return row.kind === "provider" ? row.entry.providerId : CURSOR_PROVIDER_ID;
}

export function getImportEntryTimestamp(row: ImportSessionEntry): number {
  const value = row.kind === "provider" ? row.entry.lastActivityAt : row.chat.lastUpdatedAt;
  return new Date(value).getTime();
}

export function getImportEntryCwd(row: ImportSessionEntry): string | null {
  return row.kind === "provider" ? row.entry.cwd : row.chat.cwd;
}

export function isImportEntryAlreadyImported(row: ImportSessionEntry): boolean {
  return row.kind === "cursor" && row.chat.importedAgentId !== null;
}

export function mergeImportEntries(
  providerEntries: ReadonlyArray<FetchRecentProviderSessionEntry>,
  cursorChats: ReadonlyArray<CursorImportEntryData>,
): ImportSessionEntry[] {
  const rows: ImportSessionEntry[] = [
    ...providerEntries.map((entry): ImportSessionEntry => ({ kind: "provider", entry })),
    ...cursorChats.map((chat): ImportSessionEntry => ({ kind: "cursor", chat })),
  ];
  rows.sort((left, right) => getImportEntryTimestamp(right) - getImportEntryTimestamp(left));
  return rows;
}

export function filterImportEntriesByProvider(
  rows: ReadonlyArray<ImportSessionEntry>,
  selectedProvider: string,
): ImportSessionEntry[] {
  if (selectedProvider === ALL_FILTER_VALUE) return [...rows];
  return rows.filter((row) => getImportEntryProviderId(row) === selectedProvider);
}

export function getImportEntryTitle(row: ImportSessionEntry): string {
  if (row.kind === "provider") return getSessionTitle(row.entry);
  return row.chat.title?.trim() || i18n.t("cursorImport.untitled");
}

export function getImportEntryPreview(row: ImportSessionEntry): string {
  if (row.kind === "provider") return getPromptPreview(row.entry);
  const meta = [
    row.chat.model,
    row.chat.isSubagent ? (row.chat.subagentTypeName ?? i18n.t("cursorImport.subagent")) : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
  return meta || row.chat.subtitle?.trim() || i18n.t("importSession.preview.noPrompt");
}

/**
 * Hosts without `importSessionSearch` only search Cursor chats on the daemon, so
 * provider rows are filtered here with the same fields a user sees.
 */
export function matchesImportEntryQuery(row: ImportSessionEntry, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [getImportEntryTitle(row), getImportEntryPreview(row), getImportEntryCwd(row) ?? ""].some(
    (value) => value.toLowerCase().includes(needle),
  );
}

export interface EmptyStateInputs {
  isLoadingSessions: boolean;
  allQueriesErrored: boolean;
  isQueryingProviders: boolean;
  allQueriesSettled: boolean;
  selectedProvider: string;
  hasQuery: boolean;
  aggregatedCount: number;
  visibleCount: number;
  totalAlreadyImportedCount: number;
  providerLabelById: ReadonlyMap<string, string>;
}

export function computeEmptyState(input: EmptyStateInputs): {
  showEmptyState: boolean;
  emptyStateTitle: string;
} {
  const showEmptyState =
    !input.isLoadingSessions &&
    !input.allQueriesErrored &&
    input.isQueryingProviders &&
    input.allQueriesSettled &&
    input.visibleCount === 0;
  if (!showEmptyState) {
    return { showEmptyState, emptyStateTitle: "" };
  }
  // A query narrowing the list to nothing is a different answer from a host with
  // nothing to import, and the recovery is different too.
  if (input.hasQuery) {
    return { showEmptyState, emptyStateTitle: i18n.t("importSession.empty.noMatches") };
  }
  const isFilteredEmpty = input.selectedProvider !== ALL_FILTER_VALUE && input.aggregatedCount > 0;
  if (isFilteredEmpty) {
    const label = input.providerLabelById.get(input.selectedProvider) ?? input.selectedProvider;
    return {
      showEmptyState,
      emptyStateTitle: i18n.t("importSession.empty.noProviderSessions", { provider: label }),
    };
  }
  if (input.totalAlreadyImportedCount > 0) {
    return {
      showEmptyState,
      emptyStateTitle: i18n.t("importSession.empty.alreadyImported"),
    };
  }
  return { showEmptyState, emptyStateTitle: i18n.t("importSession.empty.noRecent") };
}

export interface ImportSheetStatusInput {
  isClientReady: boolean;
  isWaitingForSnapshot: boolean;
  isSnapshotUnsupported: boolean;
  providersToFetchCount: number | null;
  providerQueries: ReadonlyArray<SessionsQueryResult>;
  cursorEnabled: boolean;
  cursorLoading: boolean;
  cursorErrored: boolean;
  cursorUnavailable: boolean;
  showFilter: boolean;
  hasProviderErrors: boolean;
  importErrored: boolean;
  visibleCount: number;
  selectedProvider: string;
  hasQuery: boolean;
  aggregatedCount: number;
  totalAlreadyImportedCount: number;
  providerLabelById: ReadonlyMap<string, string>;
}

export interface ImportSheetStatus {
  isLoadingSessions: boolean;
  isCursorErrored: boolean;
  showCursorUnavailable: boolean;
  hasNoImportableProviders: boolean;
  hasCursorStatus: boolean;
  showListHeader: boolean;
  showEmptyState: boolean;
  emptyStateTitle: string;
}

function isProviderListLoading(queries: ReadonlyArray<SessionsQueryResult>): boolean {
  return queries.some((query) => query.isLoading || query.isPending);
}

function didAllProvidersFail(queries: ReadonlyArray<SessionsQueryResult>): boolean {
  // Listing reads cache failures on `requestError` instead of throwing, so React Query's
  // `isError` stays false after a provider cannot be listed.
  return queries.every((query) => query.isError || query.data?.requestError != null);
}

function didAllProvidersSettle(queries: ReadonlyArray<SessionsQueryResult>): boolean {
  return queries.every((query) => !query.isLoading && !query.isPending);
}

function computeIsLoading(input: ImportSheetStatusInput): boolean {
  if (input.isWaitingForSnapshot || input.cursorLoading) return true;
  if (input.providerQueries.length === 0) return false;
  return isProviderListLoading(input.providerQueries);
}

function computeAllErrored(input: ImportSheetStatusInput): boolean {
  if (input.providerQueries.length === 0) {
    return input.cursorEnabled && input.cursorErrored;
  }
  if (!didAllProvidersFail(input.providerQueries)) return false;
  return !input.cursorEnabled || input.cursorErrored;
}

function computeAllSettled(input: ImportSheetStatusInput): boolean {
  const providersSettled =
    input.providerQueries.length === 0 || didAllProvidersSettle(input.providerQueries);
  const cursorSettled = !input.cursorEnabled || !input.cursorLoading;
  return providersSettled && cursorSettled;
}

function shouldShowListHeader(input: {
  status: ImportSheetStatusInput;
  hasCursorStatus: boolean;
  hasNoImportableProviders: boolean;
  isLoadingSessions: boolean;
}): boolean {
  const { status } = input;
  if (input.hasCursorStatus || !status.isClientReady || status.showFilter) return true;
  if (status.isSnapshotUnsupported || input.hasNoImportableProviders) return true;
  if (input.isLoadingSessions && status.visibleCount === 0) return true;
  return status.importErrored || status.hasProviderErrors;
}

/**
 * One place decides what the sheet shows around the rows: loading, errors,
 * empty state, and whether the header block is needed at all.
 */
export function resolveImportSheetStatus(input: ImportSheetStatusInput): ImportSheetStatus {
  const hasProviderQueries = input.providerQueries.length > 0;
  const hasAnySource = hasProviderQueries || input.cursorEnabled;
  const isLoadingSessions = computeIsLoading(input);
  const allQueriesErrored = computeAllErrored(input);
  const allQueriesSettled = computeAllSettled(input);
  const { showEmptyState, emptyStateTitle } = computeEmptyState({
    isLoadingSessions,
    allQueriesErrored,
    isQueryingProviders: hasAnySource,
    allQueriesSettled,
    selectedProvider: input.selectedProvider,
    hasQuery: input.hasQuery,
    aggregatedCount: input.aggregatedCount,
    visibleCount: input.visibleCount,
    totalAlreadyImportedCount: input.totalAlreadyImportedCount,
    providerLabelById: input.providerLabelById,
  });
  const hasNoImportableProviders = input.providersToFetchCount === 0 && !input.cursorEnabled;
  // A host without Cursor installed should not warn on every import sheet; the
  // notice only helps when there is nothing else to import.
  const showCursorUnavailable =
    input.cursorEnabled && input.cursorUnavailable && input.visibleCount === 0;
  const hasCursorStatus = input.cursorEnabled && (input.cursorErrored || showCursorUnavailable);
  const showListHeader = shouldShowListHeader({
    status: input,
    hasCursorStatus,
    hasNoImportableProviders,
    isLoadingSessions,
  });
  return {
    isLoadingSessions,
    isCursorErrored: input.cursorErrored,
    showCursorUnavailable,
    hasNoImportableProviders,
    hasCursorStatus,
    showListHeader,
    showEmptyState,
    emptyStateTitle,
  };
}
