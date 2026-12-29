import equal from "fast-deep-equal";
import { useSessionStore, type Agent } from "@/stores/session-store";
import { preserveChosenWorkflowMode } from "@/utils/workflow-mode-selection";
import type { PendingPermission } from "@/types/shared";
import { derivePendingPermissionKey } from "@/utils/agent-snapshots";
import { settleInterruptedStreamItems } from "@/types/stream";
import { buildDraftStoreKey } from "@/stores/draft-keys";
import { useDraftStore } from "@/stores/draft-store";
import { getInitDeferred, getInitKey, rejectInitDeferred } from "@/utils/agent-initialization";
import { reduceTurnLiveness } from "@/timeline/turn-liveness";

export type PendingPermissionEntry = PendingPermission;

function withExpiredPermissions(
  next: Map<string, PendingPermission>,
  previous: Map<string, PendingPermission> | undefined,
): Map<string, PendingPermission> {
  if (!previous) return next;
  for (const [key, entry] of previous) {
    if (entry.expired && !next.has(key)) next.set(key, entry);
  }
  return next;
}

function withoutAgent(agentId: string) {
  return <T>(current: Map<string, T>): Map<string, T> => {
    if (!current.has(agentId)) return current;
    const next = new Map(current);
    next.delete(agentId);
    return next;
  };
}

/**
 * Every update arrives as a whole new agent, so each nested value (capabilities, modes, labels) is
 * a new object even when it did not change. Keep the stored value for every field that is equal,
 * and the stored agent when nothing changed, so a reader of one field sees a new value only when
 * that field changes.
 */
export function keepUnchangedFields(stored: Agent, incoming: Agent): Agent {
  const next = { ...incoming };
  let changed = Object.keys(stored).length !== Object.keys(next).length;
  for (const key of Object.keys(next) as (keyof Agent)[]) {
    if (next[key] === stored[key]) continue;
    if (key in stored && equal(next[key], stored[key])) {
      Object.assign(next, { [key]: stored[key] });
    } else {
      changed = true;
    }
  }
  return changed ? next : stored;
}

export function mergeSnapshotTurn(previous: Agent | undefined, incoming: Agent): Agent {
  if (!previous) return incoming;
  const activeTurn =
    incoming.turn.phase === "open"
      ? { turnId: incoming.turn.turnId, startedAt: incoming.turn.startedAt }
      : null;
  const turn = reduceTurnLiveness(previous.turn, {
    type: "snapshot",
    activeTurn,
    ...(incoming.turn.phase === "pending_next" ? { nextTurnPending: true } : {}),
  });
  const merged = turn === incoming.turn ? incoming : { ...incoming, turn };
  return preserveChosenWorkflowMode(previous, merged);
}

export class AgentStoreProjection {
  constructor(private readonly serverId: string) {}

  private publishActivity(agent: Agent): void {
    useSessionStore.getState().setAgentLastActivity(agent.id, agent.lastActivityAt);
  }

  /**
   * Close live rows left behind by a turn that is no longer running. The server
   * settles them on a clean stop; an interrupted daemon leaves them open.
   */
  private settleStream(agentId: string): void {
    const store = useSessionStore.getState();
    const session = store.sessions[this.serverId];
    if (!session) return;
    const tail = session.agentStreamTail.get(agentId);
    const head = session.agentStreamHead.get(agentId);
    const nextTail = tail ? settleInterruptedStreamItems(tail) : undefined;
    const nextHead = head ? settleInterruptedStreamItems(head) : undefined;
    if ((!nextTail || nextTail === tail) && (!nextHead || nextHead === head)) return;
    store.setAgentStreamState(this.serverId, agentId, {
      ...(nextTail && nextTail !== tail ? { tail: nextTail } : {}),
      ...(nextHead && nextHead !== head ? { head: nextHead } : {}),
    });
  }

  private settleIfStopped(previous: Agent | undefined, next: Agent | undefined): void {
    if (previous?.turn.phase === "open" && next?.turn.phase === "idle") {
      this.settleStream(next.id);
    }
  }

  /** Projects a single agent's effective active/detail slots into `useSessionStore`. */
  projectSingle(
    agentId: string,
    projected: { active?: Agent; detail?: Agent },
    options?: { cleanDirectorySideEffects?: boolean },
  ): void {
    const store = useSessionStore.getState();
    const previous =
      store.sessions[this.serverId]?.agents.get(agentId) ??
      store.sessions[this.serverId]?.agentDetails.get(agentId);
    store.setAgents(this.serverId, (current) => {
      const stored = current.get(agentId);
      if (projected.active) {
        if (stored === projected.active) return current;
        const next = new Map(current);
        next.set(agentId, projected.active);
        return next;
      }
      if (!stored) return current;
      const next = new Map(current);
      next.delete(agentId);
      return next;
    });

    store.setAgentDetails(this.serverId, (current) => {
      const stored = current.get(agentId);
      if (projected.detail) {
        if (stored === projected.detail) return current;
        const next = new Map(current);
        next.set(agentId, projected.detail);
        return next;
      }
      if (!stored) return current;
      const next = new Map(current);
      next.delete(agentId);
      return next;
    });

    this.settleIfStopped(previous, projected.active ?? projected.detail);

    if (projected.active) {
      this.replacePendingPermissions(projected.active);
      this.publishActivity(projected.active);
      return;
    }

    if (projected.detail) {
      this.replacePendingPermissions(projected.detail);
    }

    if (options?.cleanDirectorySideEffects) {
      this.clearDirectorySideEffects(agentId);
    }
  }

  /** Replaces the entire projected directory state in `useSessionStore`. */
  replaceProjected(input: {
    agents: Map<string, Agent>;
    details: Map<string, Agent>;
    pendingPermissions: Map<string, PendingPermissionEntry>;
    markHydrated: boolean;
  }): void {
    const store = useSessionStore.getState();
    const previousAgents = store.sessions[this.serverId]?.agents;
    store.setAgents(this.serverId, input.agents);
    store.setAgentDetails(this.serverId, input.details);
    if (previousAgents) {
      for (const [agentId, previous] of previousAgents) {
        this.settleIfStopped(previous, input.agents.get(agentId) ?? input.details.get(agentId));
      }
    }
    store.setAgentLastActivityBatch(
      new Map(Array.from(input.agents.values(), (agent) => [agent.id, agent.lastActivityAt])),
    );
    store.setPendingPermissions(
      this.serverId,
      withExpiredPermissions(
        input.pendingPermissions,
        store.sessions[this.serverId]?.pendingPermissions,
      ),
    );
    if (input.markHydrated) {
      store.setHasHydratedAgents(this.serverId, true);
    }
  }

  /** Most agent updates carry the same permissions; those leave the store untouched. */
  private replacePendingPermissions(agent: Agent): void {
    useSessionStore.getState().setPendingPermissions(this.serverId, (current) => {
      if (holdsExactly(current, agent)) return current;
      const pending = new Map(current);
      const expired: Array<[string, PendingPermission]> = [];
      for (const [key, entry] of pending) {
        if (entry.agentId !== agent.id) continue;
        if (entry.expired) expired.push([key, entry]);
        pending.delete(key);
      }
      for (const request of agent.pendingPermissions) {
        const key = derivePendingPermissionKey(agent.id, request);
        pending.set(key, { key, agentId: agent.id, request });
      }
      for (const [key, entry] of expired) {
        if (!pending.has(key)) pending.set(key, entry);
      }
      return pending;
    });
  }

  clearDirectorySideEffects(agentId: string): void {
    const store = useSessionStore.getState();
    const removeKey = withoutAgent(agentId);
    store.setQueuedMessages(this.serverId, removeKey);
    store.setInitializingAgents(this.serverId, removeKey);
    store.setPendingPermissions(this.serverId, (current) => {
      const next = new Map(current);
      for (const [key, pending] of next) if (pending.agentId === agentId) next.delete(key);
      return next.size === current.size ? current : next;
    });
    useSessionStore.setState((state) => {
      if (!state.agentLastActivity.has(agentId)) return state;
      const agentLastActivity = new Map(state.agentLastActivity);
      agentLastActivity.delete(agentId);
      return { ...state, agentLastActivity };
    });
    const initKey = getInitKey(this.serverId, agentId);
    if (getInitDeferred(initKey)) {
      rejectInitDeferred(initKey, new Error("Agent was removed during initialization"));
    }
  }

  removeFromDirectory(agentId: string): void {
    const store = useSessionStore.getState();
    const removeKey = withoutAgent(agentId);
    store.setAgents(this.serverId, removeKey);
    // Leaving the active directory (for example an archived agent loaded for history) must not
    // wipe an archived detail snapshot that an open pane is currently displaying.
    store.setAgentDetails(this.serverId, (current) => {
      const existing = current.get(agentId);
      if (!existing || existing.archivedAt != null) return current;
      const next = new Map(current);
      next.delete(agentId);
      return next;
    });
    this.clearDirectorySideEffects(agentId);
  }

  remove(agentId: string): void {
    this.removeFromDirectory(agentId);
    useSessionStore.getState().setAgentDetails(this.serverId, withoutAgent(agentId));
    useDraftStore.getState().clearDraftInput({
      draftKey: buildDraftStoreKey({ serverId: this.serverId, agentId }),
      lifecycle: "abandoned",
    });
    // Leaving the active list does not release the transcript: an archived chat open in
    // History stays readable. The viewed timeline owner releases it once nobody shows it.
    useSessionStore.getState().releaseAgentTimeline(this.serverId, agentId);
  }
}

/** Whether the store's pending permissions for the agent are exactly the ones it carries. */
function holdsExactly(pending: ReadonlyMap<string, PendingPermission>, agent: Agent): boolean {
  let held = 0;
  for (const entry of pending.values()) if (entry.agentId === agent.id) held += 1;
  if (held !== agent.pendingPermissions.length) return false;
  return agent.pendingPermissions.every((request) =>
    equal(pending.get(derivePendingPermissionKey(agent.id, request))?.request, request),
  );
}
