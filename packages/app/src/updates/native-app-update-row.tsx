import { AppearanceText as Text } from "@/appearance/text";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { settingsStyles } from "@/styles/settings";
import type { OtaChannel } from "@/updates/ota-channels";
import {
  formatOtaPublishedAt,
  formatRunningUpdateLabel,
  resolveOtaUpdatesHint,
  shortenOtaRuntimeVersion,
} from "@/updates/ota-update-state";
import { useOtaUpdates } from "@/updates/use-ota-updates";
import { useCallback, useMemo } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";

function checkButtonLabel(
  t: ReturnType<typeof useTranslation>["t"],
  isChecking: boolean,
  isDownloading: boolean,
): string {
  if (isChecking) {
    return t("settings.about.otaUpdates.checking");
  }
  if (isDownloading) {
    return t("settings.about.otaUpdates.downloading");
  }
  return t("settings.about.otaUpdates.check");
}

function statusHintLabel(
  t: ReturnType<typeof useTranslation>["t"],
  hint: ReturnType<typeof resolveOtaUpdatesHint>,
): string | null {
  if (hint === "ready") {
    return t("settings.about.otaUpdates.readyToRestart");
  }
  if (hint === "downloading") {
    return t("settings.about.otaUpdates.downloading");
  }
  if (hint === "up-to-date") {
    return t("settings.about.otaUpdates.upToDate");
  }
  return null;
}

export function NativeAppUpdateRow() {
  const { t, i18n } = useTranslation();
  const {
    isEnabled,
    channel,
    runtimeVersion,
    runningUpdate,
    isChecking,
    isDownloading,
    isUpdatePending,
    isRestarting,
    hasCompletedCheck,
    errorMessage,
    checkForUpdates,
    switchChannel,
    restartToUpdate,
  } = useOtaUpdates();

  const channelOptions = useMemo(
    () => [
      { value: "stable" as const, label: t("settings.about.otaChannel.stable") },
      { value: "nightly" as const, label: t("settings.about.otaChannel.nightly") },
      { value: "homolog" as const, label: t("settings.about.otaChannel.homolog") },
    ],
    [t],
  );

  const handleChannelChange = useCallback(
    (nextChannel: OtaChannel) => {
      void switchChannel(nextChannel);
    },
    [switchChannel],
  );

  const handleCheckForUpdates = useCallback(() => {
    void checkForUpdates();
  }, [checkForUpdates]);

  const handleRestartToUpdate = useCallback(() => {
    void restartToUpdate();
  }, [restartToUpdate]);

  if (!isEnabled) {
    return null;
  }

  const runningLabel = formatRunningUpdateLabel(runningUpdate, {
    embeddedLabel: t("settings.about.otaUpdates.embedded"),
    formatDate: (iso) => formatOtaPublishedAt(iso, i18n.language),
  });
  const hint = resolveOtaUpdatesHint({
    isUpdatePending,
    isDownloading,
    hasCompletedCheck,
    errorMessage,
  });
  const hintLabel = statusHintLabel(t, hint);
  const shortRuntime = shortenOtaRuntimeVersion(runtimeVersion);
  const busy = isChecking || isDownloading || isRestarting;
  const canRestart = isUpdatePending && !busy;

  return (
    <>
      <View style={[settingsStyles.row, settingsStyles.rowBorder, styles.channelRow]}>
        <View style={[settingsStyles.rowContent, styles.channelContent]}>
          <Text style={settingsStyles.rowTitle}>{t("settings.about.otaChannel.label")}</Text>
          <Text style={settingsStyles.rowHint}>{t("settings.about.otaChannel.description")}</Text>
        </View>
        <SegmentedControl
          value={channel}
          onValueChange={handleChannelChange}
          options={channelOptions}
        />
      </View>
      <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
        <View style={settingsStyles.rowContent}>
          <Text style={settingsStyles.rowTitle}>{t("settings.about.otaUpdates.label")}</Text>
          <Text style={settingsStyles.rowHint}>{runningLabel}</Text>
          {shortRuntime ? (
            <Text style={settingsStyles.rowHint}>
              {t("settings.about.otaUpdates.runtime", { runtime: shortRuntime })}
            </Text>
          ) : null}
          {hintLabel ? <Text style={settingsStyles.rowHint}>{hintLabel}</Text> : null}
          {errorMessage ? <Text style={settingsStyles.rowError}>{errorMessage}</Text> : null}
        </View>
        <View style={styles.actions}>
          <Button variant="outline" onPress={handleCheckForUpdates} disabled={busy}>
            {checkButtonLabel(t, isChecking, isDownloading)}
          </Button>
          <Button
            variant="default"
            loading={isRestarting}
            onPress={handleRestartToUpdate}
            disabled={!canRestart}
          >
            {t("settings.about.otaUpdates.restart")}
          </Button>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  channelRow: {
    flexDirection: "column",
    alignItems: "stretch",
    gap: theme.spacing[3],
  },
  channelContent: {
    marginRight: 0,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
}));
