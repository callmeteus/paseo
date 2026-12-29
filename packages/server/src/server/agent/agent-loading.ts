import type { Logger } from "pino";

import type { AgentSlashCommand } from "./agent-sdk-types.js";
import type { AgentManager, ManagedAgent } from "./agent-manager.js";
import { dedupeSlashCommands } from "./agent-projections.js";
import type { AgentStorage, StoredAgentRecord } from "./agent-storage.js";
import type { DaemonCaller } from "../authorization/index.js";

export class AgentNotFoundError extends Error {
  constructor(agentId: string) {
    super(`Agent not found: ${agentId}`);
    this.name = "AgentNotFoundError";
  }
}

export type AgentLoaderManager = Pick<
  AgentManager,
  "ensureAgentInitialized" | "getAgent" | "loadAgentFromRecord"
> &
  Partial<
    Pick<
      AgentManager,
      | "reconcilePendingProviderSwitch"
      | "hydrateTimelineFromProvider"
      | "reconcileTimelineFromProvider"
      | "repairPortedTimelineIfEmpty"
    >
  >;

export type InteractiveAgentLoaderManager = AgentLoaderManager &
  Pick<AgentManager, "ensureInteractiveSession">;

export interface EnsureAgentLoadedDeps {
  agentManager: AgentLoaderManager;
  agentStorage: AgentStorage;
  purpose?: "history";
  caller?: DaemonCaller;
  logger: Logger;
}

export interface EnsureInteractiveAgentLoadedDeps {
  agentManager: InteractiveAgentLoaderManager;
  agentStorage: AgentStorage;
  purpose: "interactive";
  caller?: DaemonCaller;
  logger: Logger;
}

/** The agent's history to read: from its runtime, or stored, with no provider session opened. */
export type AgentHistorySource =
  | { kind: "live"; agent: ManagedAgent }
  | { kind: "stored"; record: StoredAgentRecord };

export interface LoadAgentHistoryDeps extends EnsureAgentLoadedDeps {
  agentManager: AgentLoaderManager & Pick<AgentManager, "hasStoredHistory">;
}

/**
 * Resolves an agent for reading its history. A loaded agent is read live. A stored agent whose
 * history the timeline holds is read without resuming its provider, so it reads even when its
 * provider is no longer available. Otherwise the provider is resumed, which imports its history
 * and requires the provider.
 */
export async function loadAgentHistory(
  agentId: string,
  deps: LoadAgentHistoryDeps,
): Promise<AgentHistorySource> {
  const live = deps.agentManager.getAgent(agentId);
  if (live) return { kind: "live", agent: live };
  await deps.agentManager.reconcilePendingProviderSwitch?.(agentId);
  const record = await deps.agentStorage.get(agentId);
  if (!record) throw new AgentNotFoundError(agentId);
  if (await deps.agentManager.hasStoredHistory(agentId)) {
    return { kind: "stored", record };
  }
  return { kind: "live", agent: await ensureAgentLoaded(agentId, deps) };
}

export type AgentCommandsResult =
  | { kind: "commands"; commands: AgentSlashCommand[] }
  | { kind: "unsupported" }
  | { kind: "not_found" };

export type AgentCommandsManager = AgentLoaderManager &
  Pick<
    AgentManager,
    "queryLiveAgentCommands" | "waitForAgentClose" | "reconcilePendingProviderSwitch"
  >;

export interface LoadAgentCommandsDeps extends EnsureAgentLoadedDeps {
  agentManager: AgentCommandsManager;
}

function readStoredCommandsResult(stored: StoredAgentRecord): AgentCommandsResult {
  return {
    kind: "commands",
    commands: stored.lastCommands ? dedupeSlashCommands(stored.lastCommands) : [],
  };
}

/**
 * Resolves slash commands for an agent without waking asleep or history-only sessions
 * when `lastCommands` is already persisted. Waits for in-flight close/reload operations
 * and reconciles any committed provider switch before trusting stored commands.
 */
export async function loadAgentCommands(
  agentId: string,
  deps: LoadAgentCommandsDeps,
): Promise<AgentCommandsResult> {
  await deps.agentManager.waitForAgentClose(agentId);
  // Check the record even when loaded: a timeline read loads an archived agent for history,
  // and listing its commands would start the provider process.
  const initialStored = await deps.agentStorage.get(agentId);
  if (initialStored?.archivedAt) {
    return { kind: "not_found" };
  }

  const live = await deps.agentManager.queryLiveAgentCommands(agentId);
  if (live.kind !== "unavailable") {
    return live;
  }

  // A concurrent close, cleanup, or reload may have started between the initial wait and query.
  await deps.agentManager.waitForAgentClose(agentId);
  let stored = initialStored;
  if (deps.agentManager.getAgent(agentId) || initialStored) {
    await deps.agentManager.reconcilePendingProviderSwitch(agentId);
    stored = await deps.agentStorage.get(agentId);
    if (stored?.archivedAt) {
      return { kind: "not_found" };
    }
  }

  if (stored && stored.lastCommands !== undefined) {
    return readStoredCommandsResult(stored);
  }

  if (deps.agentManager.getAgent(agentId) || stored) {
    await ensureAgentLoaded(agentId, deps);
    const upgraded = await deps.agentManager.queryLiveAgentCommands(agentId, {
      upgradeHistory: true,
    });
    return upgraded.kind === "unavailable" ? { kind: "not_found" } : upgraded;
  }

  return { kind: "not_found" };
}

export async function ensureAgentLoaded(
  agentId: string,
  deps: EnsureAgentLoadedDeps | EnsureInteractiveAgentLoadedDeps,
): Promise<ManagedAgent> {
  const loaded = await deps.agentManager.ensureAgentInitialized(agentId, async () => {
    await deps.agentManager.reconcilePendingProviderSwitch?.(agentId);
    const record = await deps.agentStorage.get(agentId);
    const snapshot = await deps.agentManager.loadAgentFromRecord(
      agentId,
      deps.purpose,
      deps.caller ? { caller: deps.caller } : undefined,
    );
    deps.logger.info({ agentId }, "Agent loaded from stored record");

    await deps.agentManager.hydrateTimelineFromProvider?.(agentId);
    if (record?.persistence) {
      // The prime path is a no-op on resume: the durable timeline survives, so
      // anything the provider gained while the daemon was down is appended here.
      try {
        const result = await deps.agentManager.reconcileTimelineFromProvider?.(agentId, {
          markUnread: !record.archivedAt,
          // Replaying history is not new user-visible activity. Keep the reason stored before
          // the restart (permission, error, question) instead of flattening it to "finished".
          preserveAttention: Boolean(record.requiresAttention && record.attentionReason),
        });
        if (result && result.appended > 0) {
          deps.logger.info(
            { agentId, appended: result.appended },
            "Appended provider messages missed while the daemon was down",
          );
        }
      } catch (error) {
        deps.logger.warn({ err: error, agentId }, "Failed to reconcile timeline on resume");
      }
    }
    if (record?.migratedFrom) {
      // The target provider session starts empty, so the pre-port conversation
      // can only come from Paseo. A record that lost those rows shows a blank
      // chat; recover it from the archived source once.
      await deps.agentManager
        .repairPortedTimelineIfEmpty?.(agentId)
        .catch((error: unknown) =>
          deps.logger.warn({ err: error, agentId }, "Failed to restore ported chat history"),
        );
    }

    return deps.agentManager.getAgent(agentId) ?? snapshot;
  });
  if (deps.purpose === "interactive" && deps.agentManager.getAgent(agentId)) {
    return deps.agentManager.ensureInteractiveSession(agentId);
  }
  return loaded;
}
