import {
  OPEN_AGENT_TAB_LABEL,
  PARENT_AGENT_ID_LABEL,
  PARENT_SERVER_ID_LABEL,
} from "@getpaseo/protocol/agent-labels";
import { describe, expect, it } from "vitest";
import type { Agent } from "@/stores/session-store";
import type { WorkspaceTab } from "@/workspace-tabs/model";
import { shallow } from "zustand/shallow";
import {
  buildCloseAgentTabLabels,
  getAgentTabsNeedingOpenLabel,
  isSameWorkspaceSubagent,
  selectOpenTabAgents,
} from "./open-tab-labels";
import { createOpenAgentTabLabelReconciler } from "./use-open-agent-tab-labels";

const clientLabel = "paseo.open-agent-tab.client-1";
const labels = [OPEN_AGENT_TAB_LABEL, clientLabel];

function tab(agentId: string, createdAt: number): WorkspaceTab {
  return { tabId: `agent_${agentId}`, target: { kind: "agent", agentId }, createdAt };
}

function agent(input: {
  id: string;
  serverId?: string;
  workspaceId?: string | null;
  parentAgentId?: string | null;
  open?: boolean;
  archived?: boolean;
  labels?: Record<string, string>;
  updatedAt?: number;
}): Agent {
  return {
    id: input.id,
    serverId: input.serverId ?? "srv",
    workspaceId: input.workspaceId === undefined ? "ws-1" : input.workspaceId,
    parentAgentId: input.parentAgentId ?? null,
    archivedAt: input.archived ? new Date("2026-10-01T00:00:00.000Z") : null,
    updatedAt: new Date(input.updatedAt ?? 0),
    labels: {
      ...(input.parentAgentId ? { [PARENT_AGENT_ID_LABEL]: input.parentAgentId } : {}),
      ...(input.open ? { [OPEN_AGENT_TAB_LABEL]: "true", [clientLabel]: "true" } : {}),
      ...input.labels,
    },
  } as Agent;
}

describe("getAgentTabsNeedingOpenLabel", () => {
  it("marks every present agent tab, including root agents", () => {
    const agents = new Map([
      ["background-child", agent({ id: "background-child", parentAgentId: "parent" })],
      ["focused-child", agent({ id: "focused-child", parentAgentId: "parent" })],
      ["root", agent({ id: "root" })],
    ]);

    expect(
      getAgentTabsNeedingOpenLabel({
        tabs: [tab("background-child", 1), tab("root", 2), tab("focused-child", 3)],
        getAgent: (agentId) => agents.get(agentId),
        labels,
        pendingAgentIds: new Set(),
      }),
    ).toEqual(["background-child", "root", "focused-child"]);
  });

  it("skips tabs already marked for every client or currently being marked", () => {
    const agents = new Map([
      [
        "marked",
        agent({
          id: "marked",
          parentAgentId: "parent",
          labels: { [OPEN_AGENT_TAB_LABEL]: "true", [clientLabel]: "true" },
        }),
      ],
      ["pending", agent({ id: "pending", parentAgentId: "parent" })],
    ]);

    expect(
      getAgentTabsNeedingOpenLabel({
        tabs: [tab("marked", 1), tab("pending", 2)],
        getAgent: (agentId) => agents.get(agentId),
        labels,
        pendingAgentIds: new Set(["pending"]),
      }),
    ).toEqual([]);
  });

  it("does not reopen a restored tab older than the close marker", () => {
    const agents = new Map([
      [
        "closed",
        agent({
          id: "closed",
          labels: { [OPEN_AGENT_TAB_LABEL]: "false" },
          updatedAt: 10,
        }),
      ],
      [
        "reopened",
        agent({
          id: "reopened",
          labels: { [OPEN_AGENT_TAB_LABEL]: "false" },
          updatedAt: 5,
        }),
      ],
    ]);

    expect(
      getAgentTabsNeedingOpenLabel({
        tabs: [tab("closed", 4), tab("reopened", 6)],
        getAgent: (agentId) => agents.get(agentId),
        labels,
        pendingAgentIds: new Set(),
      }),
    ).toEqual(["reopened"]);
  });

  it("marks an agent again when only the client-scoped label is missing", () => {
    const agents = new Map([
      ["global-only", agent({ id: "global-only", labels: { [OPEN_AGENT_TAB_LABEL]: "true" } })],
    ]);

    expect(
      getAgentTabsNeedingOpenLabel({
        tabs: [tab("global-only", 1)],
        getAgent: (agentId) => agents.get(agentId),
        labels,
        pendingAgentIds: new Set(),
      }),
    ).toEqual(["global-only"]);
  });
});

describe("isSameWorkspaceSubagent", () => {
  it("keeps only active same-workspace children", () => {
    const agents = new Map([
      ["parent", agent({ id: "parent", workspaceId: "ws-1" })],
      ["child", agent({ id: "child", parentAgentId: "parent", workspaceId: "ws-1" })],
      ["cross-ws", agent({ id: "cross-ws", parentAgentId: "parent", workspaceId: "ws-2" })],
      [
        "cross-host",
        agent({
          id: "cross-host",
          parentAgentId: "parent",
          workspaceId: "ws-1",
          labels: { [PARENT_SERVER_ID_LABEL]: "srv-other" },
        }),
      ],
      ["archived", agent({ id: "archived", parentAgentId: "parent", archived: true })],
      ["root", agent({ id: "root" })],
      ["archived-parent", agent({ id: "archived-parent", archived: true })],
      [
        "child-of-archived",
        agent({ id: "child-of-archived", parentAgentId: "archived-parent", workspaceId: "ws-1" }),
      ],
    ]);
    const getAgent = (agentId: string) => agents.get(agentId);

    expect(isSameWorkspaceSubagent(agents.get("child"), getAgent)).toBe(true);
    expect(isSameWorkspaceSubagent(agents.get("cross-ws"), getAgent)).toBe(false);
    expect(isSameWorkspaceSubagent(agents.get("cross-host"), getAgent)).toBe(false);
    expect(isSameWorkspaceSubagent(agents.get("archived"), getAgent)).toBe(false);
    expect(isSameWorkspaceSubagent(agents.get("root"), getAgent)).toBe(false);
    expect(isSameWorkspaceSubagent(agents.get("child-of-archived"), getAgent)).toBe(false);
  });
});

describe("buildCloseAgentTabLabels", () => {
  it("closes the global marker and every client-scoped marker", () => {
    expect(
      buildCloseAgentTabLabels({
        [OPEN_AGENT_TAB_LABEL]: "true",
        [clientLabel]: "true",
        "paseo.open-agent-tab.client-2": "true",
        "custom.label": "value",
      }),
    ).toEqual({
      [OPEN_AGENT_TAB_LABEL]: "false",
      [clientLabel]: "false",
      "paseo.open-agent-tab.client-2": "false",
    });
  });

  it("still writes the global marker when no labels exist", () => {
    expect(buildCloseAgentTabLabels(null)).toEqual({ [OPEN_AGENT_TAB_LABEL]: "false" });
  });
});

describe("createOpenAgentTabLabelReconciler", () => {
  it("holds open/closed label updates while offline and flushes them on reconnect", async () => {
    let connected = false;
    const updates: Array<{ agentId: string; labels: Record<string, string> }> = [];
    const agents = new Map([
      ["parent", agent({ id: "parent", workspaceId: "ws-1" })],
      ["child", agent({ id: "child", parentAgentId: "parent", workspaceId: "ws-1", open: true })],
    ]);

    const reconciler = createOpenAgentTabLabelReconciler({
      label: clientLabel,
      getAgent: (agentId) => agents.get(agentId),
      getClient: () => ({
        updateAgent: async (agentId, patch) => {
          updates.push({ agentId, labels: patch.labels ?? {} });
          const current = agents.get(agentId);
          if (current && patch.labels) {
            agents.set(agentId, {
              ...current,
              labels: { ...current.labels, ...patch.labels },
            });
          }
        },
      }),
      isConnected: () => connected,
    });

    reconciler.setDesired("child", "closed");
    await Promise.resolve();
    await Promise.resolve();

    expect(updates).toEqual([]);
    expect(reconciler.getEntry("child")).toMatchObject({ desired: "closed", phase: "scheduled" });

    connected = true;
    reconciler.flush();
    await reconciler.whenSettled("child");

    expect(updates).toEqual([{ agentId: "child", labels: { [clientLabel]: "false" } }]);
    expect(reconciler.getEntry("child")).toBeUndefined();
    reconciler.dispose();
  });
});

describe("selectOpenTabAgents", () => {
  function stateWith(agents: Agent[]) {
    return {
      sessions: {
        srv: { agents: new Map(agents.map((entry) => [entry.id, entry])), agentDetails: new Map() },
      },
    };
  }

  it("stays equal when only an agent without an open tab changes", () => {
    const open = agent({ id: "open" });
    const before = selectOpenTabAgents(stateWith([open, agent({ id: "elsewhere" })]), {
      serverId: "srv",
      agentIds: ["open"],
    });
    const after = selectOpenTabAgents(stateWith([open, agent({ id: "elsewhere" })]), {
      serverId: "srv",
      agentIds: ["open"],
    });

    expect(shallow(before, after)).toBe(true);
  });

  it("changes when an agent with an open tab changes", () => {
    const elsewhere = agent({ id: "elsewhere" });
    const before = selectOpenTabAgents(stateWith([agent({ id: "open" }), elsewhere]), {
      serverId: "srv",
      agentIds: ["open"],
    });
    const after = selectOpenTabAgents(stateWith([agent({ id: "open" }), elsewhere]), {
      serverId: "srv",
      agentIds: ["open"],
    });

    expect(shallow(before, after)).toBe(false);
  });

  it("falls back to agent details and returns null for unknown agents", () => {
    const detail = agent({ id: "detail" });
    const state = {
      sessions: {
        srv: { agents: new Map<string, Agent>(), agentDetails: new Map([["detail", detail]]) },
      },
    };

    expect(
      selectOpenTabAgents(state, { serverId: "srv", agentIds: ["detail", "missing"] }),
    ).toEqual([detail, null]);
  });
});
