import { PARENT_AGENT_ID_LABEL, PARENT_SERVER_ID_LABEL } from "@getpaseo/protocol/agent-labels";
import { describe, expect, it } from "vitest";
import { resolveCloseAgentTabPolicy } from "./close-tab-policy";

function makeAgent(
  overrides: Partial<{
    serverId: string;
    workspaceId: string | undefined;
    parentAgentId: string | null;
    labels: Record<string, string>;
    archivedAt: Date | null;
  }> = {},
) {
  return {
    serverId: "srv-1",
    workspaceId: "ws-1",
    parentAgentId: null,
    labels: {
      ...(overrides.parentAgentId ? { [PARENT_AGENT_ID_LABEL]: overrides.parentAgentId } : {}),
      ...overrides.labels,
    },
    archivedAt: null,
    ...overrides,
    ...(overrides.labels || overrides.parentAgentId
      ? {
          labels: {
            ...(overrides.parentAgentId
              ? { [PARENT_AGENT_ID_LABEL]: overrides.parentAgentId }
              : {}),
            ...overrides.labels,
          },
        }
      : {}),
  };
}

describe("resolveCloseAgentTabPolicy", () => {
  it("keeps a root agent tab close layout-only", () => {
    expect(resolveCloseAgentTabPolicy(makeAgent({ parentAgentId: null }))).toEqual({
      kind: "layout-only",
    });
  });

  it("keeps same-workspace subagent tab close layout-only", () => {
    expect(
      resolveCloseAgentTabPolicy(
        makeAgent({ parentAgentId: "parent-agent", workspaceId: "ws-1" }),
        {
          workspaceId: "ws-1",
        },
      ),
    ).toEqual({
      kind: "layout-only",
    });
  });

  it("keeps cross-workspace subagent tab close layout-only", () => {
    expect(
      resolveCloseAgentTabPolicy(
        makeAgent({ parentAgentId: "parent-agent", workspaceId: "ws-child" }),
        { workspaceId: "ws-parent" },
      ),
    ).toEqual({
      kind: "layout-only",
    });
  });

  it("keeps cross-host subagent tab close layout-only", () => {
    expect(
      resolveCloseAgentTabPolicy(
        makeAgent({
          serverId: "srv-child",
          parentAgentId: "parent-agent",
          workspaceId: "ws-1",
          labels: { [PARENT_SERVER_ID_LABEL]: "srv-parent" },
        }),
        { workspaceId: "ws-1" },
      ),
    ).toEqual({
      kind: "layout-only",
    });
  });

  it("keeps subagent tab close layout-only when the parent is archived or unloaded", () => {
    expect(
      resolveCloseAgentTabPolicy(
        makeAgent({ parentAgentId: "parent-agent", workspaceId: "ws-1" }),
        undefined,
      ),
    ).toEqual({
      kind: "layout-only",
    });
  });

  it("keeps read-only archived agent preview tab close layout-only", () => {
    expect(
      resolveCloseAgentTabPolicy(
        makeAgent({ parentAgentId: null, archivedAt: new Date("2026-10-01T00:00:00.000Z") }),
      ),
    ).toEqual({
      kind: "layout-only",
    });
  });

  it("keeps the missing-agent fallback layout-only", () => {
    expect(resolveCloseAgentTabPolicy(null)).toEqual({ kind: "layout-only" });
    expect(resolveCloseAgentTabPolicy(undefined)).toEqual({ kind: "layout-only" });
  });
});
