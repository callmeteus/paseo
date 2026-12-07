import { useMemo } from "react";
import { useSessionStore, type Agent } from "@/stores/session-store";
import { getParentAgentIdFromLabels } from "@getpaseo/protocol/agent-labels";
import { getMaestroScope, isMaestroChat, type MaestroScope } from "@getpaseo/protocol/maestro";

export function useMaestroChat(serverId: string | undefined, agentId: string | undefined) {
  const labels = useSessionStore((state) =>
    serverId && agentId ? (state.sessions[serverId]?.agents?.get(agentId)?.labels ?? null) : null,
  );
  const isMaestro = isMaestroChat(labels);
  const scope: MaestroScope = getMaestroScope(labels);
  return { isMaestro, scope };
}

export interface MaestroWorker {
  id: string;
  title: string | null;
  status: Agent["status"];
  provider: Agent["provider"];
  model: string | null;
  lastError: string | null;
  turnOpen: boolean;
  attentionReason: NonNullable<Agent["attentionReason"]> | null;
  attention: boolean;
}

const EMPTY_WORKERS: MaestroWorker[] = [];

/**
 * Subscribe to the agent map, then derive rows. Building a row object inside
 * the store selector returns a new snapshot on every read, and React unmounts
 * the chat with maximum update depth.
 */
export function useMaestroWorkers(serverId: string, parentAgentId: string): MaestroWorker[] {
  const agents = useSessionStore((state) => state.sessions[serverId]?.agents);
  return useMemo(() => collectMaestroWorkers(agents, parentAgentId), [agents, parentAgentId]);
}

function collectMaestroWorkers(
  agents: Map<string, Agent> | undefined,
  parentAgentId: string,
): MaestroWorker[] {
  if (!agents) return EMPTY_WORKERS;
  const rows: MaestroWorker[] = [];
  for (const agent of agents.values()) {
    if (agent.archivedAt) continue;
    if (getParentAgentIdFromLabels(agent.labels) !== parentAgentId) continue;
    rows.push({
      id: agent.id,
      title: agent.title,
      status: agent.status,
      provider: agent.provider,
      model: agent.model,
      lastError: agent.lastError?.trim() || null,
      turnOpen: agent.turn.phase === "open",
      attentionReason: agent.attentionReason ?? null,
      attention: agent.requiresAttention === true,
    });
  }
  if (rows.length === 0) return EMPTY_WORKERS;
  return rows;
}
