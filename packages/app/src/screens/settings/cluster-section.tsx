import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Switch } from "@/components/ui/switch";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { hostExclusionList, hostIsAnnounced, hostSyncsName } from "@/hosts/cluster-membership";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useSettings, type ClusterPreferences } from "@/hooks/use-settings";
import { getHostRuntimeStore, useHosts, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { settingsStyles } from "@/styles/settings";
import { ICON_SIZE } from "@/styles/theme";
import { withUnistyles } from "react-native-unistyles";
import Network from "lucide-react-native/icons/network";
import { HostStatusDot } from "@/components/host-status-dot";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import { HostOfflineConnectionBanner } from "@/screens/settings/host-page";
import type { HostProfile } from "@/types/host-connection";

const ThemedNetwork = withUnistyles(Network);

interface ClusterSectionProps {
  /** When set, shows the per-daemon flags for that host in addition to the device preferences. */
  serverId?: string;
}

function ClusterToggleCard({
  title,
  hint,
  value,
  onChange,
  testID,
}: {
  title: string;
  hint: string;
  value: boolean;
  onChange: (next: boolean) => void;
  testID: string;
}) {
  const handleValueChange = useCallback((next: boolean) => onChange(next), [onChange]);
  return (
    <SettingsCard testID={testID}>
      <SettingsRow label={title} hint={hint}>
        <Switch
          value={value}
          onValueChange={handleValueChange}
          accessibilityLabel={title}
          testID={`${testID}-switch`}
        />
      </SettingsRow>
    </SettingsCard>
  );
}

function ClusterHostToggle({
  title,
  accessibilityLabel,
  value,
  onChange,
  testID,
}: {
  title: string;
  accessibilityLabel: string;
  value: boolean;
  onChange: (next: boolean) => void;
  testID: string;
}) {
  const handleValueChange = useCallback((next: boolean) => onChange(next), [onChange]);
  return (
    <SettingsRow label={title}>
      <Switch
        value={value}
        onValueChange={handleValueChange}
        accessibilityLabel={accessibilityLabel}
        testID={testID}
      />
    </SettingsRow>
  );
}

function ClusterHostRow({
  host,
  showSync,
  showAnnounce,
  syncsName,
  announced,
  onSyncChange,
  onAnnounceChange,
}: {
  host: HostProfile;
  showSync: boolean;
  showAnnounce: boolean;
  syncsName: boolean;
  announced: boolean;
  onSyncChange: (serverId: string, include: boolean) => void;
  onAnnounceChange: (serverId: string, include: boolean) => void;
}) {
  const { t } = useTranslation();
  const label = host.label?.trim() || host.serverId;
  const onSync = useCallback(
    (next: boolean) => onSyncChange(host.serverId, next),
    [host.serverId, onSyncChange],
  );
  const onAnnounce = useCallback(
    (next: boolean) => onAnnounceChange(host.serverId, next),
    [host.serverId, onAnnounceChange],
  );
  const leading = useMemo(
    () => <ThemedNetwork size={ICON_SIZE.md} uniProps={mutedIconColorMapping} />,
    [],
  );
  return (
    <View>
      <SettingsRow label={label} hint={host.serverId} leading={leading}>
        <HostStatusDot serverId={host.serverId} />
      </SettingsRow>
      {showSync ? (
        <View style={settingsStyles.rowBorder}>
          <ClusterHostToggle
            title={t("settings.cluster.hostSyncName")}
            accessibilityLabel={t("settings.cluster.hostSyncNameA11y", { host: label })}
            value={syncsName}
            onChange={onSync}
            testID={`cluster-host-sync-${host.serverId}`}
          />
        </View>
      ) : null}
      {showAnnounce ? (
        <View style={settingsStyles.rowBorder}>
          <ClusterHostToggle
            title={t("settings.cluster.hostAnnounce")}
            accessibilityLabel={t("settings.cluster.hostAnnounceA11y", { host: label })}
            value={announced}
            onChange={onAnnounce}
            testID={`cluster-host-announce-${host.serverId}`}
          />
        </View>
      ) : null}
    </View>
  );
}

export function ClusterSection({ serverId }: ClusterSectionProps) {
  const { t } = useTranslation();
  const hosts = useHosts();
  const { settings, updateSettings } = useSettings();
  const isConnected = useHostRuntimeIsConnected(serverId ?? "");
  const { config, patchConfig } = useDaemonConfig(serverId ?? "");
  const cluster = settings.cluster;
  const hasConfig = Boolean(config);

  const saveCluster = useCallback(
    (next: ClusterPreferences, mirror: boolean) => {
      void updateSettings({ cluster: next }).then(() => {
        if (mirror) getHostRuntimeStore().refreshClusterMirror();
        return undefined;
      });
    },
    [updateSettings],
  );

  const onAutoSyncChange = useCallback(
    (next: boolean) => {
      saveCluster({ ...cluster, autoSyncNames: next }, false);
      if (serverId) void patchConfig({ cluster: { syncHostNames: next } });
    },
    [saveCluster, cluster, serverId, patchConfig],
  );
  const onAnnounceChange = useCallback(
    (next: boolean) => {
      saveCluster({ ...cluster, announceHosts: next }, true);
      if (serverId) void patchConfig({ cluster: { announceHosts: next } });
    },
    [saveCluster, cluster, serverId, patchConfig],
  );
  const onHostSyncChange = useCallback(
    (hostId: string, include: boolean) => {
      saveCluster(
        {
          ...cluster,
          syncExcluded: hostExclusionList(cluster.syncExcluded, { serverId: hostId, include }),
        },
        false,
      );
    },
    [saveCluster, cluster],
  );
  const onHostAnnounceChange = useCallback(
    (hostId: string, include: boolean) => {
      saveCluster(
        {
          ...cluster,
          announceExcluded: hostExclusionList(cluster.announceExcluded, {
            serverId: hostId,
            include,
          }),
        },
        true,
      );
    },
    [saveCluster, cluster],
  );
  const onDaemonAnnounceChange = useCallback(
    (next: boolean) => void patchConfig({ cluster: { announceHosts: next } }),
    [patchConfig],
  );
  const onDaemonSyncChange = useCallback(
    (next: boolean) => void patchConfig({ cluster: { syncHostNames: next } }),
    [patchConfig],
  );

  return (
    <>
      {serverId ? (
        <HostOfflineConnectionBanner serverId={serverId} showFallback={!isConnected && hasConfig} />
      ) : null}
      <SettingsSection title={t("settings.cluster.title")}>
        <ClusterToggleCard
          title={t("settings.cluster.autoSyncNamesTitle")}
          hint={t("settings.cluster.autoSyncNamesHint")}
          value={cluster.autoSyncNames}
          onChange={onAutoSyncChange}
          testID="cluster-auto-sync-names-card"
        />
        <ClusterToggleCard
          title={t("settings.cluster.announceHostsTitle")}
          hint={t("settings.cluster.announceHostsHint")}
          value={cluster.announceHosts}
          onChange={onAnnounceChange}
          testID="cluster-announce-hosts-card"
        />
        {serverId && hasConfig ? (
          <SettingsCard testID="cluster-daemon-config-card">
            <SettingsRow
              label={t("settings.cluster.daemonConfigTitle")}
              hint={t("settings.cluster.daemonConfigHint")}
            />
            <SettingsRow label={t("settings.cluster.daemonAnnounceTitle")}>
              <Switch
                value={config?.cluster?.announceHosts === true}
                onValueChange={onDaemonAnnounceChange}
                disabled={!isConnected}
                accessibilityLabel={t("settings.cluster.daemonAnnounceTitle")}
                testID="cluster-daemon-announce-switch"
              />
            </SettingsRow>
            <SettingsRow label={t("settings.cluster.daemonSyncNamesTitle")}>
              <Switch
                value={config?.cluster?.syncHostNames === true}
                onValueChange={onDaemonSyncChange}
                disabled={!isConnected}
                accessibilityLabel={t("settings.cluster.daemonSyncNamesTitle")}
                testID="cluster-daemon-sync-switch"
              />
            </SettingsRow>
          </SettingsCard>
        ) : null}
      </SettingsSection>

      <SettingsSection title={t("settings.cluster.hostsTitle")}>
        {hosts.length === 0 ? (
          <SettingsCard>
            <SettingsRow hint={t("settings.cluster.hostsEmpty")} />
          </SettingsCard>
        ) : (
          <SettingsCard testID="cluster-hosts-card">
            {hosts.map((host) => (
              <ClusterHostRow
                key={host.serverId}
                host={host}
                showSync={cluster.autoSyncNames}
                showAnnounce={cluster.announceHosts}
                syncsName={hostSyncsName(cluster, host.serverId)}
                announced={hostIsAnnounced(cluster, host.serverId)}
                onSyncChange={onHostSyncChange}
                onAnnounceChange={onHostAnnounceChange}
              />
            ))}
          </SettingsCard>
        )}
      </SettingsSection>
    </>
  );
}
