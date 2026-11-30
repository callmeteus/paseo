import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { SettingsCard } from "@/components/settings";
import { SettingsInfoTip } from "@/components/settings/headings/settings-info-tip";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { settingsStyles } from "@/styles/settings";

export function SessionHooksCard({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const isConnected = useHostRuntimeIsConnected(serverId);

  if (!isConnected) return null;

  return (
    <SettingsCard testID="host-page-session-hooks-card">
      <View style={settingsStyles.row}>
        <View style={settingsStyles.rowContent}>
          <View style={styles.titleRow}>
            <Text style={settingsStyles.rowTitle}>
              {t("settings.host.agents.sessionHooks.title")}
            </Text>
            <SettingsInfoTip
              title={t("settings.host.agents.sessionHooks.title")}
              info={t("settings.host.agents.sessionHooks.info")}
            />
          </View>
          <Text style={settingsStyles.rowHint}>{t("settings.host.agents.sessionHooks.hint")}</Text>
        </View>
      </View>
    </SettingsCard>
  );
}

const styles = StyleSheet.create((theme) => ({
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
}));
