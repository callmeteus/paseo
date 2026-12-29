import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { SettingsCard, SettingsInfoTip, SettingsRow } from "@/components/settings";

export function SessionHooksCard({ serverId: _serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const infoTip = useMemo(
    () => (
      <SettingsInfoTip
        title={t("settings.host.agents.sessionHooks.title")}
        info={t("settings.host.agents.sessionHooks.info")}
      />
    ),
    [t],
  );

  return (
    <SettingsCard testID="host-page-session-hooks-card">
      <SettingsRow
        label={t("settings.host.agents.sessionHooks.title")}
        labelAccessory={infoTip}
        hint={t("settings.host.agents.sessionHooks.hint")}
      />
    </SettingsCard>
  );
}
