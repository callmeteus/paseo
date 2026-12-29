import { useCallback, useEffect, useMemo, useState } from "react";
import { useActiveHostServerId } from "@/hooks/use-active-host-server-id";
import { useAppSettings } from "@/hooks/use-settings";
import { useHostRegistryLoaded } from "@/runtime/host-runtime";
import {
  isUsageHostPending,
  resolveUsageHostId,
  resolveUsageModalHostId,
  type UsageHost,
  type UsageHostChoice,
} from "./model";
import { clearUsageHost, setUsageHost } from "./preferences";
import { useUsageHosts } from "./queries";

function useUsageHostChoice(): UsageHostChoice {
  const { settings, updateSettings } = useAppSettings();
  const activeServerId = useActiveHostServerId();
  const hosts = useUsageHosts();
  const pickedServerId = settings.usage.serverId;
  const [pickAnchorServerId, setPickAnchorServerId] = useState<string | null>(activeServerId);
  const [droppedPickId, setDroppedPickId] = useState<string | null>(null);

  if (activeServerId && !pickAnchorServerId) {
    setPickAnchorServerId(activeServerId);
  }

  const activeHostChanged = Boolean(
    pickAnchorServerId && activeServerId && pickAnchorServerId !== activeServerId,
  );
  if (activeHostChanged) {
    setPickAnchorServerId(activeServerId);
    if (pickedServerId) setDroppedPickId(pickedServerId);
  }
  if (droppedPickId && pickedServerId !== droppedPickId) {
    setDroppedPickId(null);
  }

  useEffect(() => {
    if (!droppedPickId) return;
    void updateSettings((current) => {
      if (current.usage.serverId !== droppedPickId) return {};
      return { usage: clearUsageHost(current.usage) };
    });
  }, [droppedPickId, updateSettings]);

  const stalePick = Boolean(
    activeHostChanged || (droppedPickId && pickedServerId === droppedPickId),
  );
  return {
    pickedServerId: stalePick ? null : pickedServerId,
    activeServerId,
    pickAnchorServerId: stalePick ? activeServerId : pickAnchorServerId,
    hosts,
  };
}

/**
 * The host the sidebar Usage row reads, or null when none reports usage; `pending` while that is
 * only because the saved hosts are still loading or one is still connecting.
 */
export function useSidebarUsageHost(): { serverId: string | null; pending: boolean } {
  const choice = useUsageHostChoice();
  const hostsLoaded = useHostRegistryLoaded();
  const serverId = resolveUsageHostId(choice);
  return { serverId, pending: serverId === null && (!hostsLoaded || isUsageHostPending(choice)) };
}

/**
 * The host the Usage modal shows, and the hosts to pick from. A pick
 * is saved on the device, so the sidebar Usage row and later visits show the same host.
 */
export function useUsageHostSelection(): {
  serverId: string | null;
  connectedHosts: UsageHost[];
  select: (serverId: string) => void;
} {
  const { updateSettings } = useAppSettings();
  const choice = useUsageHostChoice();
  const connectedHosts = useMemo(
    () => choice.hosts.filter((host) => host.isConnected),
    [choice.hosts],
  );
  const select = useCallback(
    (serverId: string) => {
      void updateSettings((current) => ({ usage: setUsageHost(current.usage, serverId) }));
    },
    [updateSettings],
  );
  return { serverId: resolveUsageModalHostId(choice), connectedHosts, select };
}

/** The hosts to choose between, and which one is shown. */
export interface UsageHostSelection {
  hosts: UsageHost[];
  serverId: string;
  onSelect: (serverId: string) => void;
}

/** Whether there is more than one host to show usage for. */
export function hasHostChoice(
  hostSelection: UsageHostSelection | undefined,
): hostSelection is UsageHostSelection {
  return (hostSelection?.hosts.length ?? 0) > 1;
}
