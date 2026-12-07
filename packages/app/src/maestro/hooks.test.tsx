/**
 * @vitest-environment jsdom
 */
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { parentAddressLabels } from "@getpaseo/protocol/agent-labels";
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useSessionStore, type Agent } from "@/stores/session-store";
import { useMaestroWorkers } from "./hooks";

const SERVER_ID = "server";
const PARENT_ID = "maestro";
const AGENT_TIMESTAMP = new Date("2026-12-07T18:00:00.000Z");

const AGENT_DEFAULTS: Agent = {
  serverId: SERVER_ID,
  id: "agent",
  provider: "cursor",
  status: "idle",
  turn: { phase: "idle", cancellationRequestId: null },
  createdAt: AGENT_TIMESTAMP,
  updatedAt: AGENT_TIMESTAMP,
  lastUserMessageAt: null,
  lastActivityAt: AGENT_TIMESTAMP,
  capabilities: {
    supportsStreaming: true,
    supportsSessionPersistence: true,
    supportsDynamicModes: false,
    supportsMcpServers: false,
    supportsReasoningStream: false,
    supportsToolInvocations: false,
  },
  currentModeId: null,
  availableModes: [],
  pendingPermissions: [],
  persistence: null,
  title: null,
  cwd: "/repo",
  model: "composer",
  parentAgentId: null,
  labels: {},
};

afterEach(() => {
  useSessionStore.getState().clearSession(SERVER_ID);
});

describe("useMaestroWorkers", () => {
  it("keeps a stable list of the live workers when the maestro chat opens", () => {
    const parent: Agent = {
      ...AGENT_DEFAULTS,
      id: PARENT_ID,
      title: "Maestro",
      labels: { "paseo.maestro": "1" },
    };
    const worker: Agent = {
      ...AGENT_DEFAULTS,
      id: "worker",
      title: "Check the deploy",
      status: "running",
      turn: {
        phase: "open",
        cancellationRequestId: null,
        startedAt: AGENT_TIMESTAMP,
        turnId: "turn-1",
      },
      lastError: "  ssh refused  ",
      requiresAttention: true,
      attentionReason: "error",
      labels: parentAddressLabels({ serverId: SERVER_ID, agentId: PARENT_ID }),
    };
    const archived: Agent = {
      ...worker,
      id: "archived",
      title: "Old worker",
      archivedAt: AGENT_TIMESTAMP,
    };
    const other: Agent = {
      ...worker,
      id: "other",
      title: "Other",
      archivedAt: null,
      labels: parentAddressLabels({ serverId: SERVER_ID, agentId: "someone-else" }),
    };
    useSessionStore.getState().initializeSession(SERVER_ID, {} as DaemonClient);
    useSessionStore.getState().setAgents(
      SERVER_ID,
      new Map([
        [parent.id, parent],
        [worker.id, worker],
        [archived.id, archived],
        [other.id, other],
      ]),
    );

    const { result, rerender } = renderHook(() => useMaestroWorkers(SERVER_ID, PARENT_ID));

    expect(result.current).toEqual([
      {
        id: "worker",
        title: "Check the deploy",
        status: "running",
        provider: "cursor",
        model: "composer",
        lastError: "ssh refused",
        turnOpen: true,
        attentionReason: "error",
        attention: true,
      },
    ]);
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
