import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { SidebarLayout } from "@getpaseo/protocol/messages";
import {
  applySidebarLayout,
  captureSidebarLayout,
  isNewerSidebarLayout,
  sidebarLayoutContentEqual,
  sidebarLayoutHasContent,
} from "./sidebar-layout";
import { useHostTabOrderStore } from "./host-tab-order-store";
import { useSidebarOrderStore } from "./sidebar-order-store";

const PUSH_DEBOUNCE_MS = 300;

export interface SidebarLayoutClient {
  serverId: string;
  client: DaemonClient;
}

type CapableClients = () => readonly SidebarLayoutClient[];

let applyingRemote = false;
let lastPushed: SidebarLayout | null = null;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let started = false;
let listCapableClients: CapableClients = () => [];

export function startSidebarLayoutSync(listClients: CapableClients): void {
  listCapableClients = listClients;
  if (started) return;
  started = true;
  lastPushed = captureSidebarLayout();
  useSidebarOrderStore.subscribe(onLocalLayoutChange);
  useHostTabOrderStore.subscribe(onLocalLayoutChange);
}

export async function hydrateSidebarLayoutFromHost(client: DaemonClient): Promise<void> {
  await waitForLocalPersist();
  const remote = await client.getSidebarLayout();
  const local = captureSidebarLayout();
  if (!remote) {
    if (sidebarLayoutHasContent(local) || local.updatedAt) {
      await pushLayoutToHosts(stampLocalLayout(local));
    }
    return;
  }
  if (isNewerSidebarLayout(remote.updatedAt, local.updatedAt || null)) {
    applyRemoteSidebarLayout(remote);
    await pushLayoutToHosts(remote);
    return;
  }
  if (sidebarLayoutHasContent(local) || local.updatedAt) {
    await pushLayoutToHosts(stampLocalLayout(local));
  }
}

export function applyRemoteSidebarLayout(layout: SidebarLayout): void {
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
  const current = captureSidebarLayout();
  if (current.updatedAt === layout.updatedAt && sidebarLayoutContentEqual(current, layout)) {
    lastPushed = layout;
    return;
  }
  applyingRemote = true;
  try {
    applySidebarLayout(layout);
    lastPushed = layout;
  } finally {
    applyingRemote = false;
  }
}

function onLocalLayoutChange(): void {
  if (applyingRemote) return;
  const snapshot = captureSidebarLayout();
  if (lastPushed && sidebarLayoutContentEqual(snapshot, lastPushed)) return;
  const next = stampLocalLayout(snapshot);
  lastPushed = next;
  schedulePush(next);
}

function stampLocalLayout(layout: SidebarLayout): SidebarLayout {
  const updatedAt = new Date().toISOString();
  applyingRemote = true;
  try {
    useSidebarOrderStore.setState({ layoutUpdatedAt: updatedAt });
  } finally {
    applyingRemote = false;
  }
  return { ...layout, updatedAt };
}

function schedulePush(layout: SidebarLayout): void {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    if (!lastPushed || lastPushed.updatedAt !== layout.updatedAt) return;
    void pushLayoutToHosts(layout);
  }, PUSH_DEBOUNCE_MS);
}

async function pushLayoutToHosts(layout: SidebarLayout): Promise<void> {
  const hosts = listCapableClients();
  await Promise.all(
    hosts.map(async ({ client }) => {
      try {
        const stored = await client.setSidebarLayout(layout);
        if (isNewerSidebarLayout(stored.updatedAt, layout.updatedAt)) {
          applyRemoteSidebarLayout(stored);
        }
      } catch (error) {
        console.warn("[SidebarLayout] Failed to sync layout to host", error);
      }
    }),
  );
}

function waitForLocalPersist(): Promise<void> {
  return Promise.all([
    waitForHydration(useSidebarOrderStore.persist),
    waitForHydration(useHostTabOrderStore.persist),
  ]).then(() => undefined);
}

function waitForHydration(persistApi: {
  hasHydrated: () => boolean;
  onFinishHydration: (fn: () => void) => () => void;
}): Promise<void> {
  if (persistApi.hasHydrated()) return Promise.resolve();
  return new Promise((resolve) => {
    const unsub = persistApi.onFinishHydration(() => {
      unsub();
      resolve();
    });
  });
}
