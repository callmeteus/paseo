import { DaemonConnectionError, type DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { getOpenAgentTabLabel, OPEN_AGENT_TAB_LABEL } from "@getpaseo/protocol/agent-labels";
import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useSessionStore, type Agent } from "@/stores/session-store";
import {
  createDesiredStateReconciler,
  type DesiredStateReconciler,
} from "@/sync/desired-state-reconciler";
import { getOrCreateClientId } from "@/utils/client-id";
import { normalizeWorkspaceOpaqueId } from "@/utils/workspace-identity";
import type { WorkspaceTab } from "@/workspace-tabs/model";
import {
  getAgentTabsNeedingOpenLabel,
  isSameWorkspaceSubagent,
  selectOpenTabAgents,
} from "./open-tab-labels";

function increment(value: number): number {
  return value + 1;
}

export type OpenAgentTabLabelState = "open" | "closed";

export interface OpenAgentTabLabelReconcilerPorts {
  label: string;
  getAgent: (agentId: string) => Agent | null | undefined;
  getClient: () => Pick<DaemonClient, "updateAgent"> | null;
  isConnected: () => boolean;
  onError?: (agentId: string, desired: OpenAgentTabLabelState, error: unknown) => void;
}

export function createOpenAgentTabLabelReconciler(
  ports: OpenAgentTabLabelReconcilerPorts,
): DesiredStateReconciler<OpenAgentTabLabelState> {
  return createDesiredStateReconciler<OpenAgentTabLabelState>({
    getObserved: (agentId) => {
      const agent = ports.getAgent(agentId);
      if (!isSameWorkspaceSubagent(agent, ports.getAgent)) {
        return "closed";
      }
      return agent.labels[ports.label] === "true" ? "open" : "closed";
    },
    shouldHoldOnError: (error) =>
      error instanceof DaemonConnectionError ||
      (error instanceof Error && error.name === "DaemonConnectionError"),
    apply: async (agentId, target) => {
      const client = ports.getClient();
      if (!client || !ports.isConnected()) {
        throw new DaemonConnectionError("Host is disconnected", "DAEMON_CONNECTION_LOST");
      }
      await client.updateAgent(agentId, {
        labels: { [ports.label]: target === "open" ? "true" : "false" },
      });
    },
    onError: (agentId, desired, error) => {
      ports.onError?.(agentId, desired, error);
    },
  });
}

export function useOpenAgentTabLabels(input: {
  client: Pick<DaemonClient, "updateAgent"> | null;
  serverId: string;
  workspaceId?: string | null;
  tabs: WorkspaceTab[];
  closingTabIds?: ReadonlySet<string>;
  enabled: boolean;
  isConnected?: boolean;
  getClientId?: () => Promise<string>;
}): void {
  const [label, setLabel] = useState<string | null>(null);
  const closingTabIds = input.closingTabIds;
  // The close command clears the label before it removes the tab from the layout.
  const tabs = useMemo(
    () => (closingTabIds ? input.tabs.filter((tab) => !closingTabIds.has(tab.tabId)) : input.tabs),
    [closingTabIds, input.tabs],
  );
  const openAgentIds = useMemo(
    () => tabs.flatMap((tab) => (tab.target.kind === "agent" ? [tab.target.agentId] : [])),
    [tabs],
  );
  // Only the agents with open tabs can need a label. Subscribing to the whole agent map would
  // re-render the workspace screen on every update to any agent on the host.
  const openAgents = useSessionStore(
    useShallow((state) =>
      selectOpenTabAgents(state, { serverId: input.serverId, agentIds: openAgentIds }),
    ),
  );
  const pendingAgentIdsRef = useRef(new Set<string>());
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [retryVersion, setRetryVersion] = useState(0);

  const clientRef = useRef(input.client);
  clientRef.current = input.client;
  const isConnected = input.isConnected ?? true;
  const isConnectedRef = useRef(isConnected);
  isConnectedRef.current = isConnected;
  const serverIdRef = useRef(input.serverId);
  serverIdRef.current = input.serverId;
  const trackedSubagentIdsRef = useRef(new Set<string>());
  const reconcilerRef = useRef<{
    label: string;
    reconciler: DesiredStateReconciler<OpenAgentTabLabelState>;
  } | null>(null);
  const getClientId = input.getClientId ?? getOrCreateClientId;

  useEffect(
    () => () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const clientId = await getClientId();
        if (!cancelled) {
          setLabel(getOpenAgentTabLabel(clientId));
        }
      } catch (error) {
        console.warn("[OpenAgentTabLabels] Failed to resolve client ID", { error });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getClientId]);

  useEffect(() => {
    if (!label) {
      reconcilerRef.current = null;
      trackedSubagentIdsRef.current.clear();
      return;
    }

    const reconciler = createOpenAgentTabLabelReconciler({
      label,
      getAgent: (agentId) => {
        const session = useSessionStore.getState().sessions[serverIdRef.current];
        return session?.agents.get(agentId) ?? session?.agentDetails.get(agentId);
      },
      getClient: () => clientRef.current,
      isConnected: () => isConnectedRef.current,
      onError: (agentId, desired, error) => {
        console.warn("[OpenAgentTabLabels] Failed to sync open subagent tab", {
          error,
          agentId,
          desired,
        });
      },
    });
    const trackedSubagentIds = trackedSubagentIdsRef.current;
    reconcilerRef.current = { label, reconciler };

    return () => {
      reconciler.flush();
      reconciler.dispose();
      if (reconcilerRef.current?.reconciler === reconciler) {
        reconcilerRef.current = null;
      }
      trackedSubagentIds.clear();
    };
  }, [input.serverId, input.workspaceId, label]);

  useEffect(() => {
    const client = input.client;
    if (!client || !input.enabled || !isConnected) {
      return;
    }

    const agentsById = new Map(openAgentIds.map((agentId, index) => [agentId, openAgents[index]]));
    for (const agentId of pendingAgentIdsRef.current) {
      if (!agentsById.has(agentId)) {
        pendingAgentIdsRef.current.delete(agentId);
      }
    }
    if (agentsById.size === 0) {
      return;
    }

    void (async () => {
      try {
        const clientId = await getClientId();
        const labels = [OPEN_AGENT_TAB_LABEL, getOpenAgentTabLabel(clientId)];
        const agentIds = getAgentTabsNeedingOpenLabel({
          tabs,
          getAgent: (agentId) => agentsById.get(agentId),
          labels,
          pendingAgentIds: pendingAgentIdsRef.current,
        });
        for (const agentId of agentIds) {
          pendingAgentIdsRef.current.add(agentId);
          try {
            await client.updateAgent(agentId, {
              labels: Object.fromEntries(labels.map((entry) => [entry, "true"])),
            });
          } catch (error) {
            console.warn("[OpenAgentTabLabels] Failed to mark open agent tab", {
              error,
              agentId,
            });
            retryTimerRef.current ??= setTimeout(() => {
              retryTimerRef.current = null;
              setRetryVersion(increment);
            }, 2_000);
          } finally {
            pendingAgentIdsRef.current.delete(agentId);
          }
        }
      } catch (error) {
        console.warn("[OpenAgentTabLabels] Failed to resolve client ID", { error });
      }
    })();
  }, [
    getClientId,
    input.client,
    input.enabled,
    isConnected,
    openAgentIds,
    openAgents,
    retryVersion,
    tabs,
  ]);

  useEffect(() => {
    const active = reconcilerRef.current;
    if (!active || !input.enabled || !label) {
      return;
    }
    const { reconciler } = active;
    const session = useSessionStore.getState().sessions[input.serverId];
    const openById = new Map(openAgentIds.map((agentId, index) => [agentId, openAgents[index]]));
    const lookupAgent = (agentId: string): Agent | null | undefined =>
      openById.get(agentId) ?? session?.agents.get(agentId) ?? session?.agentDetails.get(agentId);

    const openSameWorkspaceSubagents = new Set<string>();
    for (const agentId of openAgentIds) {
      reconciler.onObservedChange(agentId);
      const agent = lookupAgent(agentId);
      if (isSameWorkspaceSubagent(agent, lookupAgent)) {
        openSameWorkspaceSubagents.add(agentId);
        trackedSubagentIdsRef.current.add(agentId);
        reconciler.setDesired(agentId, "open");
      } else if (trackedSubagentIdsRef.current.has(agentId)) {
        reconciler.setDesired(agentId, "closed");
        trackedSubagentIdsRef.current.delete(agentId);
      }
    }

    for (const trackedId of Array.from(trackedSubagentIdsRef.current)) {
      if (openSameWorkspaceSubagents.has(trackedId)) continue;
      reconciler.onObservedChange(trackedId);
      reconciler.setDesired(trackedId, "closed");
      if (!reconciler.getEntry(trackedId)) {
        trackedSubagentIdsRef.current.delete(trackedId);
      }
    }

    const normalizedWorkspaceId = normalizeWorkspaceOpaqueId(input.workspaceId);
    if (normalizedWorkspaceId && session) {
      for (const agent of session.agents.values()) {
        if (
          agent.labels[label] === "true" &&
          !openSameWorkspaceSubagents.has(agent.id) &&
          normalizeWorkspaceOpaqueId(agent.workspaceId) === normalizedWorkspaceId &&
          isSameWorkspaceSubagent(agent, lookupAgent)
        ) {
          reconciler.setDesired(agent.id, "closed");
        }
      }
    }

    if (input.client && isConnected) {
      reconciler.flush();
    }
  }, [
    input.client,
    input.enabled,
    input.serverId,
    input.workspaceId,
    isConnected,
    label,
    openAgentIds,
    openAgents,
  ]);
}
