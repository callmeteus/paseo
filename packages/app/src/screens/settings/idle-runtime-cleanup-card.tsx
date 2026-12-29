import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { IdleRuntimeCleanupAfter } from "@getpaseo/protocol/messages";
import { SettingsCard, SettingsInfoTip, SettingsRow, SettingsSelect } from "@/components/settings";
import { Switch } from "@/components/ui/switch";
import { useDaemonConfig, useDaemonConfigMutation } from "@/hooks/use-daemon-config";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";

function useIdleRuntimeCleanup(serverId: string) {
  const { t } = useTranslation();
  const isConnected = useHostRuntimeIsConnected(serverId);
  const isSupported = useHostFeature(serverId, "idleRuntimeCleanupSetting");
  const durationSupported = useHostFeature(serverId, "idleRuntimeCleanupAfterSetting");
  const { config } = useDaemonConfig(serverId);
  const mutation = useDaemonConfigMutation(serverId);
  const afterOptions = useMemo(
    (): Array<{ value: IdleRuntimeCleanupAfter; label: string }> => [
      { value: "15m", label: t("settings.host.agents.idleRuntimeCleanup.after.15m") },
      { value: "30m", label: t("settings.host.agents.idleRuntimeCleanup.after.30m") },
      { value: "1h", label: t("settings.host.agents.idleRuntimeCleanup.after.1h") },
      { value: "2h", label: t("settings.host.agents.idleRuntimeCleanup.after.2h") },
      { value: "4h", label: t("settings.host.agents.idleRuntimeCleanup.after.4h") },
      { value: "8h", label: t("settings.host.agents.idleRuntimeCleanup.after.8h") },
      { value: "24h", label: t("settings.host.agents.idleRuntimeCleanup.after.24h") },
    ],
    [t],
  );

  const handleValueChange = useCallback(
    (next: boolean) => {
      mutation.mutate({ idleRuntimeCleanup: next });
    },
    [mutation],
  );
  const handleAfterChange = useCallback(
    (next: string) => {
      const period = afterOptions.find((option) => option.value === next);
      if (!period) return;
      mutation.mutate({ idleRuntimeCleanupAfter: period.value });
    },
    [afterOptions, mutation],
  );

  const infoTip = useMemo(
    () => (
      <SettingsInfoTip
        title={t("settings.host.agents.idleRuntimeCleanup.title")}
        info={t("settings.host.agents.idleRuntimeCleanup.info")}
      />
    ),
    [t],
  );

  return {
    t,
    isConnected,
    isSupported,
    durationSupported,
    config,
    mutation,
    afterOptions,
    handleValueChange,
    handleAfterChange,
    infoTip,
  };
}

// Host-wide, persisted, and applied live by the daemon.
export function IdleRuntimeCleanupRow({ serverId }: { serverId: string }) {
  const {
    t,
    isConnected,
    isSupported,
    durationSupported,
    config,
    mutation,
    afterOptions,
    handleValueChange,
    handleAfterChange,
    infoTip,
  } = useIdleRuntimeCleanup(serverId);

  if (!isSupported || !config) return null;

  return (
    <>
      <SettingsRow
        label={t("settings.host.agents.idleRuntimeCleanup.title")}
        labelAccessory={infoTip}
        hint={t(
          durationSupported
            ? "settings.host.agents.idleRuntimeCleanup.hintChosen"
            : "settings.host.agents.idleRuntimeCleanup.hint",
        )}
        error={mutation.error?.message}
        errorTestID="host-page-idle-runtime-cleanup-error"
        testID="host-page-idle-runtime-cleanup-card"
      >
        <Switch
          value={config.idleRuntimeCleanup !== false}
          onValueChange={handleValueChange}
          disabled={!isConnected || mutation.isPending}
          accessibilityLabel={t("settings.host.agents.idleRuntimeCleanup.title")}
          testID="host-page-idle-runtime-cleanup-switch"
        />
      </SettingsRow>
      {durationSupported ? (
        <SettingsSelect
          label={t("settings.host.agents.idleRuntimeCleanup.after.label")}
          value={config.idleRuntimeCleanupAfter ?? "1h"}
          options={afterOptions}
          onValueChange={handleAfterChange}
          disabled={!isConnected || mutation.isPending}
          testID="host-page-idle-runtime-cleanup-after"
        />
      ) : null}
    </>
  );
}

export function IdleRuntimeCleanupCard({ serverId }: { serverId: string }) {
  const {
    t,
    isConnected,
    isSupported,
    durationSupported,
    config,
    mutation,
    afterOptions,
    handleValueChange,
    handleAfterChange,
    infoTip,
  } = useIdleRuntimeCleanup(serverId);

  if (!isSupported || !config) return null;

  return (
    <SettingsCard testID="host-page-idle-runtime-cleanup-card">
      <SettingsRow
        label={t("settings.host.agents.idleRuntimeCleanup.title")}
        labelAccessory={infoTip}
        hint={t(
          durationSupported
            ? "settings.host.agents.idleRuntimeCleanup.hintChosen"
            : "settings.host.agents.idleRuntimeCleanup.hint",
        )}
        error={mutation.error?.message}
        errorTestID="host-page-idle-runtime-cleanup-error"
      >
        <Switch
          value={config.idleRuntimeCleanup !== false}
          onValueChange={handleValueChange}
          disabled={!isConnected || mutation.isPending}
          accessibilityLabel={t("settings.host.agents.idleRuntimeCleanup.title")}
          testID="host-page-idle-runtime-cleanup-switch"
        />
      </SettingsRow>
      {durationSupported ? (
        <SettingsSelect
          label={t("settings.host.agents.idleRuntimeCleanup.after.label")}
          value={config.idleRuntimeCleanupAfter ?? "1h"}
          options={afterOptions}
          onValueChange={handleAfterChange}
          disabled={!isConnected || mutation.isPending}
          testID="host-page-idle-runtime-cleanup-after"
        />
      ) : null}
    </SettingsCard>
  );
}
