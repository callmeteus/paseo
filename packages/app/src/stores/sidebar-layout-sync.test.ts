import { beforeEach, describe, expect, it } from "vitest";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { SidebarLayout } from "@getpaseo/protocol/messages";
import { applySidebarLayout } from "./sidebar-layout";
import {
  applyRemoteSidebarLayout,
  hydrateSidebarLayoutFromHost,
  startSidebarLayoutSync,
} from "./sidebar-layout-sync";
import { useHostTabOrderStore } from "./host-tab-order-store";
import { useSidebarOrderStore } from "./sidebar-order-store";

const LOCAL = {
  updatedAt: "2026-12-01T17:00:00.000Z",
  projectOrder: ["local-project"],
  pinnedWorkspaceOrder: [],
  workspaceOrderByProject: {},
  hostTabOrder: ["srv_local"],
};

const REMOTE = {
  updatedAt: "2099-01-01T00:00:00.000Z",
  projectOrder: ["remote-project"],
  pinnedWorkspaceOrder: ["srv:ws-1"],
  workspaceOrderByProject: {},
  hostTabOrder: ["srv_remote"],
};

function fakeClient(input: {
  remote?: SidebarLayout | null;
  sets?: SidebarLayout[];
}): DaemonClient {
  return {
    getSidebarLayout: async () => input.remote ?? null,
    setSidebarLayout: async (layout: SidebarLayout) => {
      input.sets?.push(layout);
      return layout;
    },
  } as unknown as DaemonClient;
}

describe("sidebar layout sync", () => {
  beforeEach(async () => {
    await useSidebarOrderStore.persist.rehydrate();
    await useHostTabOrderStore.persist.rehydrate();
    useSidebarOrderStore.setState({
      projectOrder: [],
      pinnedWorkspaceOrder: [],
      workspaceOrderByProject: {},
      layoutUpdatedAt: null,
    });
    useHostTabOrderStore.setState({ order: [] });
  });

  it("seeds an empty daemon from the local order", async () => {
    const sets: SidebarLayout[] = [];
    const client = fakeClient({ remote: null, sets });
    startSidebarLayoutSync(() => [{ serverId: "srv", client }]);
    applySidebarLayout(LOCAL);

    await hydrateSidebarLayoutFromHost(client);

    expect(sets.at(-1)?.projectOrder).toEqual(["local-project"]);
    expect(sets.at(-1)?.hostTabOrder).toEqual(["srv_local"]);
  });

  it("applies a newer remote layout over local order", async () => {
    const sets: SidebarLayout[] = [];
    const client = fakeClient({ remote: REMOTE, sets });
    startSidebarLayoutSync(() => [{ serverId: "srv", client }]);
    applySidebarLayout(LOCAL);

    await hydrateSidebarLayoutFromHost(client);

    expect(useSidebarOrderStore.getState().projectOrder).toEqual(["remote-project"]);
    expect(useHostTabOrderStore.getState().order).toEqual(["srv_remote"]);
    expect(sets[0]).toEqual(REMOTE);
  });
});

describe("sidebar layout sync guards", () => {
  beforeEach(async () => {
    await useSidebarOrderStore.persist.rehydrate();
    await useHostTabOrderStore.persist.rehydrate();
    useSidebarOrderStore.setState({
      projectOrder: [],
      pinnedWorkspaceOrder: [],
      workspaceOrderByProject: {},
      layoutUpdatedAt: null,
    });
    useHostTabOrderStore.setState({ order: [] });
  });

  it("keeps a pending newer local edit when an older remote change event arrives", async () => {
    const sets: SidebarLayout[] = [];
    const client = fakeClient({ remote: null, sets });
    startSidebarLayoutSync(() => [{ serverId: "srv", client }]);
    // The subscription attaches after persist hydration; settle it before editing.
    await new Promise((resolve) => setTimeout(resolve, 0));

    applySidebarLayout(LOCAL);
    expect(useSidebarOrderStore.getState().projectOrder).toEqual(["local-project"]);

    // An older layout arriving from another client must not wipe the unpushed edit.
    applyRemoteSidebarLayout({ ...REMOTE, updatedAt: "2020-01-01T00:00:00.000Z" });
    expect(useSidebarOrderStore.getState().projectOrder).toEqual(["local-project"]);
    expect(useHostTabOrderStore.getState().order).toEqual(["srv_local"]);

    // A genuinely newer layout still applies.
    applyRemoteSidebarLayout(REMOTE);
    expect(useSidebarOrderStore.getState().projectOrder).toEqual(["remote-project"]);
  });

  it("does not restamp and push when local content already matches the remote", async () => {
    const sets: SidebarLayout[] = [];
    // Same content as local, but the remote stamp is older, so the remote is not
    // "newer" and the hydrate falls to the push-local branch.
    const client = fakeClient({
      remote: { ...LOCAL, updatedAt: "2026-11-01T00:00:00.000Z" },
      sets,
    });

    await hydrateSidebarLayoutFromHost(client);

    expect(sets).toHaveLength(0);
  });
});
