import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { useHostQueries, useHostQuery, type HostQueriesInput } from "@/data/host-query";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useHostFeature } from "@/runtime/host-features";
import {
  aggregateSessionEntries,
  buildProviderLabelMap,
  collectProviderErrorRows,
  type CursorImportEntryData,
  matchesImportEntryQuery,
  mergeImportEntries,
  previousPageLimit,
  requiresImportSessionsHostUpgrade,
  resolveProvidersToFetch,
  type SessionsListing,
  sumFilteredAlreadyImportedCount,
} from "@/components/import-session-sheet-view-model";

export const PER_PROVIDER_LIMIT = 15;
export const CURSOR_CHAT_LIMIT = 200;
/** Long enough that a typed word is one request, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 200;

export type ImportSessionClient = Pick<
  DaemonClient,
  "fetchRecentProviderSessions" | "importAgent"
> &
  Partial<Pick<DaemonClient, "listCursorImportChats" | "importCursorChats">>;

interface ImportSessionSourcesInput {
  visible: boolean;
  client: ImportSessionClient | null;
  serverId: string | null;
  /** null lists the whole host instead of one workspace directory. */
  scopeCwd: string | null;
  workspaceId?: string | null;
  searchInput: string;
  pageLimit: number;
  hostDisconnectedMessage: string;
}

type SessionsQueryKey = ReadonlyArray<string | number | null>;

function buildSessionsQueryKey(input: {
  cwd: string | null;
  query: string;
  limit: number;
  provider?: string;
}): SessionsQueryKey {
  return [
    "recent-provider-sessions",
    input.cwd,
    input.query,
    input.limit,
    ...(input.provider === undefined ? [] : [input.provider]),
  ];
}

function buildSessionsQueriesConfig(args: {
  queryClient: ReturnType<typeof useQueryClient>;
  providersToFetch: string[] | null;
  visible: boolean;
  client: ImportSessionClient | null;
  serverId: string | null;
  cwd: string | null;
  query: string;
  limit: number;
}): HostQueriesInput<SessionsListing>[] {
  const { queryClient, providersToFetch, visible, client, serverId, cwd, query, limit } = args;
  if (providersToFetch === null) return [];
  const enabled = visible && Boolean(client);
  const previousLimit = previousPageLimit(limit);
  return providersToFetch.map((provider) => {
    const queryKey = buildSessionsQueryKey({ cwd, query, limit, provider });
    return {
      serverId,
      queryKey,
      enabled,
      // Let the user retry a failed listing without an automatic retry loop.
      retry: false,
      refetchOnMount: true,
      dataShape: "value",
      // While Load more fetches the next page, keep showing the page it grew from. React Query's
      // keepPreviousData cannot do this here: useQueries gives a changed key a new observer, which
      // has no previous data, so the rows would vanish and the list would remount at the top.
      placeholderData: () => {
        if (previousLimit === null) return undefined;
        const previous = queryClient.getQueryData<SessionsListing>(
          buildSessionsQueryKey({ cwd, query, limit: previousLimit, provider }),
        );
        return previous?.response ? { response: previous.response, requestError: null } : undefined;
      },
      // Successful listings stay fresh until invalidated; failed listings refetch when the sheet reopens.
      immutableWhen: (data) => data.requestError == null,
      read: async (hostClient): Promise<SessionsListing> => {
        try {
          const response = await hostClient.fetchRecentProviderSessions({
            ...(cwd ? { cwd } : {}),
            providers: [provider],
            limit,
            ...(query ? { query } : {}),
          });
          return { response, requestError: null };
        } catch (error) {
          // Cache the last outcome so a new fetch cannot clear the error row.
          return {
            response: queryClient.getQueryData<SessionsListing>(queryKey)?.response,
            requestError: error instanceof Error ? error.message : String(error),
          };
        }
      },
    };
  });
}

export function useImportSessionSources(input: ImportSessionSourcesInput) {
  const { visible, client, serverId, scopeCwd, workspaceId, searchInput, pageLimit } = input;
  const queryClient = useQueryClient();
  const supportsSearch = useHostFeature(serverId, "importSessionSearch");
  const supportsCursorImport = useHostFeature(serverId, "cursorImport");
  const supportsWorkspaceTarget = useHostFeature(serverId, "importSessionWorkspaceTarget");
  const canListCursorChats =
    supportsCursorImport && typeof client?.listCursorImportChats === "function";
  // Provider sessions need the host search capability; the Cursor listing always
  // supports a text query, so one search field can serve both.
  const showSearch = supportsSearch || canListCursorChats;
  const query = useDebouncedValue(showSearch ? searchInput : "", SEARCH_DEBOUNCE_MS).trim();

  const { entries: snapshotEntries, supportsSnapshot } = useProvidersSnapshot(serverId, {
    cwd: scopeCwd,
    enabled: visible,
  });
  const isSnapshotUnsupported = requiresImportSessionsHostUpgrade({
    supportsSnapshot,
    workspaceId,
    supportsWorkspaceTarget,
  });

  const providersToFetch = useMemo(
    () =>
      isSnapshotUnsupported ? null : resolveProvidersToFetch(supportsSnapshot, snapshotEntries),
    [isSnapshotUnsupported, supportsSnapshot, snapshotEntries],
  );

  const providerLabelById = useMemo(
    () => buildProviderLabelMap(snapshotEntries),
    [snapshotEntries],
  );

  const queriesConfig = useMemo(
    () =>
      buildSessionsQueriesConfig({
        queryClient,
        providersToFetch,
        visible,
        client,
        serverId,
        cwd: scopeCwd,
        query,
        limit: pageLimit,
      }),
    [queryClient, providersToFetch, visible, client, serverId, scopeCwd, query, pageLimit],
  );

  const queries = useHostQueries(queriesConfig);

  const cursorQuery = useHostQuery({
    serverId,
    queryKey: ["cursor-import-chats", scopeCwd, query],
    enabled: visible && canListCursorChats,
    retry: false,
    dataShape: "list",
    staleTimeMs: 0,
    read: async (hostClient) => {
      if (!hostClient.listCursorImportChats) {
        throw new Error(input.hostDisconnectedMessage);
      }
      return await hostClient.listCursorImportChats({
        ...(scopeCwd ? { cwd: scopeCwd } : {}),
        ...(query ? { query } : {}),
        limit: CURSOR_CHAT_LIMIT,
      });
    },
  });

  const cursorChats = useMemo<CursorImportEntryData[]>(
    () =>
      (cursorQuery.data?.chats ?? [])
        .filter((chat) => chat.cwd !== null)
        .map((chat) => ({
          composerId: chat.composerId,
          title: chat.title,
          cwd: chat.cwd,
          subtitle: chat.subtitle,
          createdAt: chat.createdAt,
          lastUpdatedAt: chat.lastUpdatedAt,
          model: chat.model,
          isSubagent: chat.isSubagent,
          subagentTypeName: chat.subagentTypeName,
          importedAgentId: chat.importedAgentId,
        })),
    [cursorQuery.data],
  );

  const providerEntries = useMemo(() => aggregateSessionEntries(queries), [queries]);
  const totalAlreadyImportedCount = useMemo(
    () => sumFilteredAlreadyImportedCount(queries),
    [queries],
  );

  // Daemons without provider search cannot narrow provider rows, so the client
  // applies the same text match the daemon would have applied.
  const matchingProviderEntries = useMemo(
    () =>
      supportsSearch
        ? providerEntries
        : providerEntries.filter((entry) =>
            matchesImportEntryQuery({ kind: "provider", entry }, query),
          ),
    [providerEntries, query, supportsSearch],
  );
  const allEntries = useMemo(
    () => mergeImportEntries(matchingProviderEntries, cursorChats),
    [matchingProviderEntries, cursorChats],
  );

  const providerErrorRows = useMemo(
    () => collectProviderErrorRows(providersToFetch, queries, providerLabelById),
    [queries, providersToFetch, providerLabelById],
  );

  // Every query settles, errors included, so this stops turning (#2512).
  const isRefreshing =
    cursorQuery.isFetching || queries.some((providerQuery) => providerQuery.isFetching);
  const isWaitingForSnapshot = supportsSnapshot && snapshotEntries === undefined;

  return {
    showSearch,
    query,
    canListCursorChats,
    supportsSnapshot,
    isWaitingForSnapshot,
    isSnapshotUnsupported,
    providersToFetch,
    providerLabelById,
    queries,
    cursorQuery,
    providerEntries,
    cursorChats,
    allEntries,
    totalAlreadyImportedCount,
    providerErrorRows,
    isRefreshing,
  };
}

export { buildSessionsQueryKey };
