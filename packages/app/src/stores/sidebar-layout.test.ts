import { beforeEach, describe, expect, it } from "vitest";
import {
  applySidebarLayout,
  captureSidebarLayout,
  isNewerSidebarLayout,
  sidebarLayoutContentEqual,
  sidebarLayoutHasContent,
} from "./sidebar-layout";
import { useHostTabOrderStore } from "./host-tab-order-store";
import { useSidebarOrderStore } from "./sidebar-order-store";

const LAYOUT = {
  updatedAt: "2026-12-01T17:00:00.000Z",
  projectOrder: ["project-a"],
  pinnedWorkspaceOrder: ["srv:ws-1"],
  workspaceOrderByProject: { "project-a": ["srv:ws-1", "srv:ws-2"] },
  hostTabOrder: ["srv_local", "srv_remote"],
};

describe("sidebar layout", () => {
  beforeEach(() => {
    useSidebarOrderStore.setState({
      projectOrder: [],
      pinnedWorkspaceOrder: [],
      workspaceOrderByProject: {},
      layoutUpdatedAt: null,
    });
    useHostTabOrderStore.setState({ order: [] });
  });

  it("treats a missing local timestamp as older than any remote write", () => {
    expect(isNewerSidebarLayout(LAYOUT.updatedAt, null)).toBe(true);
    expect(isNewerSidebarLayout("2026-12-01T16:00:00.000Z", LAYOUT.updatedAt)).toBe(false);
    expect(isNewerSidebarLayout(LAYOUT.updatedAt, LAYOUT.updatedAt)).toBe(true);
  });

  it("applies a remote layout to both local order stores", () => {
    applySidebarLayout(LAYOUT);

    expect(captureSidebarLayout()).toEqual(LAYOUT);
    expect(sidebarLayoutHasContent(LAYOUT)).toBe(true);
    expect(sidebarLayoutContentEqual(LAYOUT, captureSidebarLayout())).toBe(true);
  });
});
