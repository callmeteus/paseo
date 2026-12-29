import { hasOpenAgentTab, isOpenAgentTabClosed } from "@getpaseo/protocol/agent-labels";
import { getPortingActivity } from "@/composer/agent-controls/porting-activity";
import { selectWorkspaceBucket, type SessionAgentIndex } from "@/stores/session-agent-index";
import type { Agent } from "@/stores/session-store";
import type { WorkspaceTabSnapshot } from "@/stores/workspace-layout-actions";
import { isWorkspaceRootAgent } from "@/subagents/policies";
import { normalizeWorkspaceOpaqueId } from "@/utils/workspace-identity";

/** The agents another workspace on this host owns. */
export class ForeignAgentIds {
  static readonly none = new ForeignAgentIds(new Map(), null, null, new Set());

  private constructor(
    private readonly agents: ReadonlyMap<string, Agent>,
    private readonly workspaceId: string | null,
    /** Replaced whenever an answer drawn from `agents` may have changed. */
    private readonly ownership: object | null,
    private readonly fromDetails: ReadonlySet<string>,
  ) {}

  static forWorkspace(session: AgentVisibilitySession, workspaceId: string): ForeignAgentIds {
    const { agents, agentDetails, agentIndex } = session;
    const fromDetails = new Set<string>();
    for (const agent of agentDetails.values()) {
      if (!agents.has(agent.id) && isOwnedElsewhere(agent, workspaceId)) {
        fromDetails.add(agent.id);
      }
    }
    return new ForeignAgentIds(agents, workspaceId, agentIndex.ownership, fromDetails);
  }

  /** Answered on demand: listing them would walk every agent on the host. */
  has(agentId: string): boolean {
    const agent = this.agents.get(agentId);
    if (!agent) return this.fromDetails.has(agentId);
    return this.workspaceId !== null && isOwnedElsewhere(agent, this.workspaceId);
  }

  /** Whether `other` gives the same answers. */
  equals(other: ForeignAgentIds): boolean {
    return (
      this.workspaceId === other.workspaceId &&
      this.ownership === other.ownership &&
      setsEqual(this.fromDetails, other.fromDetails)
    );
  }
}

function isOwnedElsewhere(agent: Agent, workspaceId: string): boolean {
  const ownerId = normalizeWorkspaceOpaqueId(agent.workspaceId);
  return ownerId !== null && ownerId !== workspaceId;
}

export interface WorkspaceAgentVisibility {
  activeAgentIds: Set<string>;
  autoOpenAgentIds: Set<string>;
  foreignAgentIds: ForeignAgentIds;
  /**
   * Agents whose tab was closed on any client. The daemon keeps the label, so
   * every client sees the same closed state and prunes the tab.
   */
  hiddenAgentIds: Set<string>;
  /** Agents with an open-tab label from any client; clears stale local hidden state. */
  openedAgentIds: Set<string>;
  /** The close marker's `updatedAt`, used to keep a tab reopened after the close. */
  hiddenAgentUpdatedAtById: Map<string, number>;
}

interface AgentVisibilitySession {
  agents: ReadonlyMap<string, Agent>;
  agentDetails: ReadonlyMap<string, Agent>;
  agentIndex: SessionAgentIndex;
}

function emptyVisibility(): WorkspaceAgentVisibility {
  return {
    activeAgentIds: new Set(),
    autoOpenAgentIds: new Set(),
    foreignAgentIds: ForeignAgentIds.none,
    hiddenAgentIds: new Set(),
    openedAgentIds: new Set(),
    hiddenAgentUpdatedAtById: new Map(),
  };
}

function trackAgentTabLabels(input: {
  agent: Agent;
  hiddenAgentIds: Set<string>;
  openedAgentIds: Set<string>;
  hiddenAgentUpdatedAtById: Map<string, number>;
}): void {
  const { agent, hiddenAgentIds, openedAgentIds, hiddenAgentUpdatedAtById } = input;
  if (hasOpenAgentTab(agent.labels)) {
    openedAgentIds.add(agent.id);
  }
  if (isOpenAgentTabClosed(agent.labels)) {
    hiddenAgentIds.add(agent.id);
    hiddenAgentUpdatedAtById.set(agent.id, agent.updatedAt.getTime());
  }
}

/**
 * How long a ported chat may wait for its carry-over prompt before it is
 * treated as an ordinary chat.
 *
 * The old rule was `!agent.lastUserMessageAt`, with no deadline. A repaired
 * chat whose prompt never landed therefore stayed out of the tab bar forever,
 * which is why the app kept falling back to the previous tab.
 */
const PORTED_HANDOFF_WINDOW_MS = 120_000;

function isAwaitingPortedHandoff(source: { portedAt?: string } | undefined): boolean {
  if (!source?.portedAt) return false;
  const portedAt = Date.parse(source.portedAt);
  if (!Number.isFinite(portedAt)) return false;
  return Date.now() - portedAt < PORTED_HANDOFF_WINDOW_MS;
}

function isPortPending(input: { serverId: string | undefined; agent: Agent }): boolean {
  const source = input.agent.migratedFrom;
  if (!source) return false;
  const portSource = getPortingActivity(source.host ?? input.serverId ?? "", source.agentId);
  if (portSource) return true;
  return !input.agent.lastUserMessageAt && isAwaitingPortedHandoff(source);
}

export function deriveWorkspaceAgentVisibility(input: {
  serverId?: string;
  session: AgentVisibilitySession | undefined;
  workspaceId: string | null | undefined;
}): WorkspaceAgentVisibility {
  const { session } = input;
  const workspaceId = normalizeWorkspaceOpaqueId(input.workspaceId);
  if (!workspaceId || !session) {
    return emptyVisibility();
  }
  const { agents, agentDetails, agentIndex } = session;

  const activeAgentIds = new Set<string>();
  const autoOpenCandidates: Agent[] = [];
  const hiddenAgentIds = new Set<string>();
  const openedAgentIds = new Set<string>();
  const hiddenAgentUpdatedAtById = new Map<string, number>();
  for (const agent of selectWorkspaceBucket(agentIndex, workspaceId)?.values() ?? []) {
    trackAgentTabLabels({
      agent,
      hiddenAgentIds,
      openedAgentIds,
      hiddenAgentUpdatedAtById,
    });
    if (!agent.archivedAt) {
      // A background agent stays active so a tab opened by id isn't pruned, but never auto-opens.
      activeAgentIds.add(agent.id);
      // A ported chat stays out of the tab bar while its source port is running,
      // even though it already carries the source's historical user messages. The
      // caller navigates to it explicitly once the port finishes.
      const isPendingPort = isPortPending({ serverId: input.serverId, agent });
      if (shouldAutoOpenAgent({ agent, agents, agentDetails }) && !isPendingPort) {
        autoOpenCandidates.push(agent);
      }
    }
  }
  // Tabs open in the order their agents were created, so a workspace's first agent stays first.
  autoOpenCandidates.sort(compareAgentsByCreation);
  const autoOpenAgentIds = new Set<string>();
  for (const agent of autoOpenCandidates) {
    autoOpenAgentIds.add(agent.id);
  }
  return {
    activeAgentIds,
    autoOpenAgentIds,
    foreignAgentIds: ForeignAgentIds.forWorkspace(session, workspaceId),
    hiddenAgentIds,
    openedAgentIds,
    hiddenAgentUpdatedAtById,
  };
}

function compareAgentsByCreation(a: Agent, b: Agent): number {
  return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}

function shouldAutoOpenAgent(input: {
  agent: Agent;
  agents: ReadonlyMap<string, Agent>;
  agentDetails: ReadonlyMap<string, Agent>;
}): boolean {
  const { agent, agents, agentDetails } = input;
  if (agent.background) {
    return false;
  }
  const parentAgent = agent.parentAgentId
    ? (agents.get(agent.parentAgentId) ?? agentDetails.get(agent.parentAgentId))
    : undefined;
  return isWorkspaceRootAgent(agent, parentAgent);
}

interface AgentMapsSnapshot {
  sessions: Record<string, AgentVisibilitySession | undefined>;
}

// Session-store selectors run on every store update. Recompute only when this workspace's agents,
// the host's agent ownership or the fetched details change, and keep the previous result when a
// recompute yields the same answer so the hook's equality check stays O(1).
export function createWorkspaceAgentVisibilitySelector(input: {
  serverId: string;
  workspaceId: string | null | undefined;
}): (state: AgentMapsSnapshot) => WorkspaceAgentVisibility {
  const workspaceId = normalizeWorkspaceOpaqueId(input.workspaceId);
  let previousBucket: ReadonlyMap<string, Agent> | undefined;
  let previousOwnership: object | undefined;
  let previousAgentDetails: ReadonlyMap<string, Agent> | undefined;
  let previousVisibility: WorkspaceAgentVisibility | null = null;

  return (state) => {
    const session = state.sessions[input.serverId];
    const bucket =
      session && workspaceId ? selectWorkspaceBucket(session.agentIndex, workspaceId) : undefined;
    const ownership = session?.agentIndex.ownership;
    const agentDetails = session?.agentDetails;
    if (
      previousVisibility &&
      bucket === previousBucket &&
      ownership === previousOwnership &&
      agentDetails === previousAgentDetails
    ) {
      return previousVisibility;
    }

    const visibility = deriveWorkspaceAgentVisibility({
      serverId: input.serverId,
      session,
      workspaceId,
    });
    previousBucket = bucket;
    previousOwnership = ownership;
    previousAgentDetails = agentDetails;
    if (!previousVisibility || !workspaceAgentVisibilityEqual(previousVisibility, visibility)) {
      previousVisibility = visibility;
    }
    return previousVisibility;
  };
}

export function buildWorkspaceTabSnapshot(input: {
  agentVisibility: WorkspaceAgentVisibility;
  agentsHydrated: boolean;
  terminalsHydrated: boolean;
  terminalsSettled?: boolean;
  knownTerminalIds: Iterable<string>;
  standaloneTerminalIds: Iterable<string>;
  pendingTerminalIds?: Iterable<string>;
  hasActivePendingTerminalCreate: boolean;
  hasActivePendingDraftCreate: boolean;
}): WorkspaceTabSnapshot {
  return {
    agentsHydrated: input.agentsHydrated,
    terminalsHydrated: input.terminalsHydrated,
    ...(input.terminalsSettled !== undefined ? { terminalsSettled: input.terminalsSettled } : {}),
    activeAgentIds: input.agentVisibility.activeAgentIds,
    autoOpenAgentIds: input.agentVisibility.autoOpenAgentIds,
    foreignAgentIds: input.agentVisibility.foreignAgentIds,
    hiddenAgentIds: input.agentVisibility.hiddenAgentIds,
    openedAgentIds: input.agentVisibility.openedAgentIds,
    hiddenAgentUpdatedAtById: input.agentVisibility.hiddenAgentUpdatedAtById,
    knownTerminalIds: input.knownTerminalIds,
    standaloneTerminalIds: input.standaloneTerminalIds,
    ...(input.pendingTerminalIds ? { pendingTerminalIds: input.pendingTerminalIds } : {}),
    hasActivePendingTerminalCreate: input.hasActivePendingTerminalCreate,
    hasActivePendingDraftCreate: input.hasActivePendingDraftCreate,
  };
}

export function workspaceAgentVisibilityEqual(
  a: WorkspaceAgentVisibility,
  b: WorkspaceAgentVisibility,
): boolean {
  return (
    a === b ||
    (setsEqual(a.activeAgentIds, b.activeAgentIds) &&
      setsEqual(a.autoOpenAgentIds, b.autoOpenAgentIds) &&
      a.foreignAgentIds.equals(b.foreignAgentIds) &&
      setsEqual(a.hiddenAgentIds, b.hiddenAgentIds) &&
      setsEqual(a.openedAgentIds, b.openedAgentIds) &&
      mapsEqual(a.hiddenAgentUpdatedAtById, b.hiddenAgentUpdatedAtById))
  );
}

function mapsEqual(a: Map<string, number>, b: Map<string, number>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const [key, value] of a) {
    if (b.get(key) !== value) {
      return false;
    }
  }
  return true;
}

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const item of a) {
    if (!b.has(item)) {
      return false;
    }
  }
  return true;
}

// Prune agent tabs that are no longer active once agents are hydrated.
// Archived agents get pruned so that archiving on one client closes the tab on all clients.
export function shouldPruneWorkspaceAgentTab(input: {
  agentId: string;
  agentsHydrated: boolean;
  activeAgentIds: Set<string>;
}): boolean {
  if (!input.agentId.trim()) {
    return false;
  }
  if (!input.agentsHydrated) {
    return false;
  }
  return !input.activeAgentIds.has(input.agentId);
}
