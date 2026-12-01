import type { SidebarLayout } from "@getpaseo/protocol/messages";
import { useHostTabOrderStore } from "./host-tab-order-store";
import { useSidebarOrderStore } from "./sidebar-order-store";

export type { SidebarLayout };

export function sidebarLayoutUpdatedAtMs(updatedAt: string): number {
  const ms = Date.parse(updatedAt);
  return Number.isFinite(ms) ? ms : 0;
}

export function isNewerSidebarLayout(
  incomingUpdatedAt: string,
  currentUpdatedAt: string | null,
): boolean {
  if (!currentUpdatedAt) return true;
  return sidebarLayoutUpdatedAtMs(incomingUpdatedAt) >= sidebarLayoutUpdatedAtMs(currentUpdatedAt);
}

export function sidebarLayoutHasContent(layout: SidebarLayout): boolean {
  return (
    layout.projectOrder.length > 0 ||
    layout.pinnedWorkspaceOrder.length > 0 ||
    layout.hostTabOrder.length > 0 ||
    Object.keys(layout.workspaceOrderByProject).length > 0
  );
}

export function sidebarLayoutContentEqual(left: SidebarLayout, right: SidebarLayout): boolean {
  return (
    keysEqual(left.projectOrder, right.projectOrder) &&
    keysEqual(left.pinnedWorkspaceOrder, right.pinnedWorkspaceOrder) &&
    keysEqual(left.hostTabOrder, right.hostTabOrder) &&
    workspaceOrderEqual(left.workspaceOrderByProject, right.workspaceOrderByProject)
  );
}

export function captureSidebarLayout(): SidebarLayout {
  const order = useSidebarOrderStore.getState();
  return {
    updatedAt: order.layoutUpdatedAt ?? "",
    projectOrder: order.projectOrder,
    pinnedWorkspaceOrder: order.pinnedWorkspaceOrder,
    workspaceOrderByProject: order.workspaceOrderByProject,
    hostTabOrder: useHostTabOrderStore.getState().order,
  };
}

export function applySidebarLayout(layout: SidebarLayout): void {
  useSidebarOrderStore.setState({
    projectOrder: layout.projectOrder,
    pinnedWorkspaceOrder: layout.pinnedWorkspaceOrder,
    workspaceOrderByProject: layout.workspaceOrderByProject,
    layoutUpdatedAt: layout.updatedAt,
  });
  useHostTabOrderStore.setState({ order: layout.hostTabOrder });
}

function keysEqual(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((key, index) => key === right[index]);
}

function workspaceOrderEqual(
  left: Record<string, string[]>,
  right: Record<string, string[]>,
): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => keysEqual(left[key] ?? [], right[key] ?? []));
}
