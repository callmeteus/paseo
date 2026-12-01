import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { Logger } from "pino";
import type { SidebarLayout } from "@getpaseo/protocol/messages";
import { SidebarLayoutStore } from "./sidebar-layout-store.js";

const homes: string[] = [];
const logger = { warn: () => undefined } as unknown as Logger;

async function createStore(): Promise<{ home: string; store: SidebarLayoutStore }> {
  const home = await mkdtemp(join(tmpdir(), "paseo-sidebar-layout-"));
  homes.push(home);
  return { home, store: new SidebarLayoutStore({ paseoHome: home, logger }) };
}

function layout(overrides: Partial<SidebarLayout> = {}): SidebarLayout {
  return {
    updatedAt: "2026-12-01T17:00:00.000Z",
    projectOrder: ["project-a"],
    pinnedWorkspaceOrder: [],
    workspaceOrderByProject: {},
    hostTabOrder: ["srv_local"],
    ...overrides,
  };
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

describe("SidebarLayoutStore", () => {
  test("returns null when no layout has been saved", async () => {
    const { store } = await createStore();
    await expect(store.get()).resolves.toBeNull();
  });

  test("persists a layout and reads it back from disk", async () => {
    const { home, store } = await createStore();
    const saved = layout({
      pinnedWorkspaceOrder: ["srv:ws-1"],
      workspaceOrderByProject: { "project-a": ["srv:ws-1"] },
    });

    await expect(store.set(saved)).resolves.toEqual(saved);
    await expect(new SidebarLayoutStore({ paseoHome: home, logger }).get()).resolves.toEqual(saved);
  });

  test("keeps the newer updatedAt when two clients write", async () => {
    const { store } = await createStore();
    const older = layout({
      updatedAt: "2026-12-01T17:00:00.000Z",
      projectOrder: ["older"],
    });
    const newer = layout({
      updatedAt: "2026-12-01T18:00:00.000Z",
      projectOrder: ["newer"],
    });

    await store.set(newer);
    await expect(store.set(older)).resolves.toEqual(newer);
    await expect(store.get()).resolves.toEqual(newer);
  });

  test("notifies listeners only when the stored layout changes", async () => {
    const { store } = await createStore();
    const received: SidebarLayout[] = [];
    store.subscribe((next) => {
      received.push(next);
    });
    const first = layout({ projectOrder: ["one"] });
    const older = layout({
      updatedAt: "2026-12-01T16:00:00.000Z",
      projectOrder: ["stale"],
    });

    await store.set(first);
    await store.set(older);

    expect(received).toEqual([first]);
  });
});
