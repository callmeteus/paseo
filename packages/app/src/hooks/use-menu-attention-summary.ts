import { useMemo } from "react";
import { useHosts } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";
import {
  createMenuAttentionSummarySelector,
  type MenuAttentionSummary,
} from "@/utils/menu-attention-summary";
import { useAllDirectoryDemand } from "./use-directory-demand";

export function useMenuAttentionSummary(): MenuAttentionSummary {
  const daemons = useHosts();
  const serverIds = useMemo(() => daemons.map((daemon) => daemon.serverId), [daemons]);
  // The badge is always on screen, so every host's directory has to stay loaded even while
  // the sidebar is closed.
  useAllDirectoryDemand({ serverIds, enabled: true });
  const showBackground = useSidebarViewStore((state) => state.showBackground);
  const selectSummary = useMemo(
    () => createMenuAttentionSummarySelector({ showBackground }),
    [showBackground],
  );
  return useSessionStore(selectSummary);
}
