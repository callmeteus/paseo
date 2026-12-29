import { useCallback } from "react";
import { useActionHandler } from "@/actions";
import { useGetCurrentRouteLocation } from "@/navigation/route-location";
import { selectHostFeature } from "@/runtime/host-features";
import { useSessionStore } from "@/stores/session-store";
import { selectWorkspace } from "@/stores/session-store-hooks/selectors";
import { redirectIfArchivingActiveWorkspace } from "@/utils/sidebar-workspace-archive-redirect";
import { useWorkspaceDelete } from "@/workspace/use-workspace-delete";

function resolveDeleteTarget(selection: { serverId: string; workspaceId: string } | null) {
  if (!selection) return null;
  const sessionState = useSessionStore.getState();
  if (!selectHostFeature(sessionState, selection.serverId, "workspaceDelete")) {
    return null;
  }
  const workspace = selectWorkspace(sessionState, selection.serverId, selection.workspaceId);
  if (!workspace) return null;
  return {
    serverId: selection.serverId,
    workspaceId: workspace.id,
    workspaceKind: workspace.workspaceKind,
    name: workspace.name,
  };
}

/**
 * Like archive and pin, the delete shortcut is global: a collapsed project or status group,
 * a hidden sidebar, or focus mode must not take it away. It uses the active route selection
 * and calls the same hook as the menu item, so the key always opens the permanent-delete
 * confirmation and never removes a workspace silently.
 */
export function useGlobalWorkspaceDeleteAction() {
  const getRouteLocation = useGetCurrentRouteLocation();
  const target = resolveDeleteTarget(getRouteLocation().activeWorkspace);

  const redirectAfterDelete = useCallback(() => {
    const current = resolveDeleteTarget(getRouteLocation().activeWorkspace);
    if (!current) return;
    redirectIfArchivingActiveWorkspace({
      serverId: current.serverId,
      workspaceId: current.workspaceId,
      activeWorkspaceSelection: {
        serverId: current.serverId,
        workspaceId: current.workspaceId,
      },
    });
  }, [getRouteLocation]);

  const deleteController = useWorkspaceDelete({
    serverId: target?.serverId ?? "",
    workspaceId: target?.workspaceId ?? "",
    workspaceKind: target?.workspaceKind ?? "directory",
    name: target?.name ?? "",
    onDeleted: redirectAfterDelete,
  });

  const handle = useCallback(() => {
    const current = resolveDeleteTarget(getRouteLocation().activeWorkspace);
    if (!current) {
      return { handled: false } as const;
    }
    deleteController.deleteWorkspace();
  }, [deleteController, getRouteLocation]);

  const isEnabled = useCallback(
    () => resolveDeleteTarget(getRouteLocation().activeWorkspace) !== null,
    [getRouteLocation],
  );

  useActionHandler("paseo.workspace.delete", handle, {
    enabled: isEnabled,
  });
}
