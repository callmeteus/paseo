import { describe, expect, it } from "vitest";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import {
  createMenuAttentionSummarySelector,
  selectMenuAttentionSummary,
} from "./menu-attention-summary";

function workspace(id: string, status: WorkspaceDescriptor["status"]): WorkspaceDescriptor {
  return {
    createdAt: null,
    lastUserMessageAt: null,
    id,
    projectId: "project-1",
    projectDisplayName: "Project 1",
    projectRootPath: "/repo",
    workspaceDirectory: "/repo",
    projectKind: "git",
    workspaceKind: "local_checkout",
    name: id,
    status,
    archivingAt: null,
    statusEnteredAt: null,
    diffStat: null,
    scripts: [],
  };
}

function stateWith(...workspaces: WorkspaceDescriptor[]) {
  return {
    sessions: {
      srv_a: { workspaces: new Map(workspaces.map((entry) => [entry.id, entry])) },
    },
  };
}

describe("selectMenuAttentionSummary", () => {
  it("returns an empty summary when nothing needs attention and nothing is running", () => {
    expect(selectMenuAttentionSummary(stateWith(workspace("a", "done")))).toEqual({
      count: 0,
      tone: null,
      running: false,
    });
  });

  it("counts needs-input, failed, and finished workspaces together", () => {
    expect(
      selectMenuAttentionSummary(
        stateWith(
          workspace("a", "needs_input"),
          workspace("b", "failed"),
          workspace("c", "attention"),
          workspace("d", "done"),
        ),
      ),
    ).toEqual({
      count: 3,
      tone: "needs_input",
      running: false,
    });
  });

  it("uses failed tone when nothing needs input", () => {
    expect(
      selectMenuAttentionSummary(stateWith(workspace("a", "failed"), workspace("b", "attention"))),
    ).toEqual({
      count: 2,
      tone: "failed",
      running: false,
    });
  });

  it("uses attention tone when only finished workspaces remain", () => {
    expect(selectMenuAttentionSummary(stateWith(workspace("a", "attention")))).toEqual({
      count: 1,
      tone: "attention",
      running: false,
    });
  });

  it("marks running without adding running workspaces to the count", () => {
    expect(
      selectMenuAttentionSummary(stateWith(workspace("a", "running"), workspace("b", "attention"))),
    ).toEqual({
      count: 1,
      tone: "attention",
      running: true,
    });
  });

  it("reports running alone when nothing is waiting", () => {
    expect(selectMenuAttentionSummary(stateWith(workspace("a", "running")))).toEqual({
      count: 0,
      tone: null,
      running: true,
    });
  });

  it("counts across every host", () => {
    const state = {
      sessions: {
        srv_a: {
          workspaces: new Map([["a", workspace("a", "attention")]]),
        },
        srv_b: {
          workspaces: new Map([
            ["b", workspace("b", "needs_input")],
            ["c", workspace("c", "running")],
          ]),
        },
      },
    };
    expect(selectMenuAttentionSummary(state)).toEqual({
      count: 2,
      tone: "needs_input",
      running: true,
    });
  });

  it("leaves out background workspaces, which the sidebar hides", () => {
    const hidden = { ...workspace("a", "attention"), background: true };
    expect(selectMenuAttentionSummary(stateWith(hidden, workspace("b", "failed")))).toEqual({
      count: 1,
      tone: "failed",
      running: false,
    });
  });

  it("counts background workspaces while Show background puts them in the sidebar", () => {
    const hidden = { ...workspace("a", "running"), background: true };
    expect(selectMenuAttentionSummary(stateWith(hidden), { showBackground: true })).toEqual({
      count: 0,
      tone: null,
      running: true,
    });
  });
});

describe("createMenuAttentionSummarySelector", () => {
  it("recounts only when a workspace map is replaced", () => {
    const select = createMenuAttentionSummarySelector();
    const state = stateWith(workspace("a", "attention"));
    expect(select(state)).toEqual({
      count: 1,
      tone: "attention",
      running: false,
    });

    state.sessions.srv_a.workspaces.set("b", workspace("b", "running"));
    expect(select({ sessions: { ...state.sessions } })).toEqual({
      count: 1,
      tone: "attention",
      running: false,
    });

    expect(select(stateWith(workspace("a", "attention"), workspace("b", "running")))).toEqual({
      count: 1,
      tone: "attention",
      running: true,
    });
  });
});
