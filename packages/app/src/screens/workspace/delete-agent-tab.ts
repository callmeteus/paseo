import type { TFunction } from "i18next";
import type { ToastApi } from "@/components/toast-host";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { confirmDialog } from "@/utils/confirm-dialog";

export async function deleteAgentTab(input: {
  serverId: string;
  agentId: string;
  tabId: string | null;
  closeTab: (tabId: string) => Promise<void>;
  t: TFunction;
  toast: ToastApi;
}): Promise<void> {
  const { serverId, agentId, tabId, closeTab, t, toast } = input;
  if (!serverId || !agentId) {
    return;
  }
  const agent = useSessionStore.getState().sessions[serverId]?.agents.get(agentId) ?? null;
  const confirmed = await confirmDialog({
    title: t("workspace.tabs.confirmations.deleteAgentTitle"),
    message:
      agent?.status === "running"
        ? t("workspace.tabs.confirmations.deleteAgentRunningMessage")
        : t("workspace.tabs.confirmations.deleteAgentMessage"),
    confirmLabel: t("workspace.tabs.confirmations.deletePermanently"),
    cancelLabel: t("workspace.tabs.confirmations.cancel"),
    destructive: true,
  });
  if (!confirmed) {
    return;
  }
  if (tabId) {
    await closeTab(tabId);
  }
  const client = useSessionStore.getState().sessions[serverId]?.client ?? null;
  if (!client) {
    toast.error(t("common.errors.daemonClientUnavailable"));
    return;
  }
  try {
    await client.deleteAgent(agentId);
    try {
      getHostRuntimeStore().removeAgentSnapshot(serverId, agentId);
    } catch {
      // The host runtime may not have a directory yet; the next snapshot settles it.
    }
  } catch (error) {
    toast.error(
      error instanceof Error ? error.message : t("workspace.tabs.toasts.failedToDeleteAgent"),
    );
  }
}
