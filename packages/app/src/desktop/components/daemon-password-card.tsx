import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { Field, FormTextInput } from "@/components/ui/form-field";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useIsCompactFormFactor } from "@/constants/layout";
import {
  applyDesktopDaemonPassword,
  type DaemonPasswordClient,
} from "@/desktop/daemon/apply-password";
import {
  getDesktopDaemonPasswordConfigured,
  setDesktopDaemonPassword,
  validateDaemonPasswordDraft,
} from "@/desktop/daemon/password";
import {
  getHostRuntimeStore,
  isHostRuntimeConnected,
  useHostMutations,
} from "@/runtime/host-runtime";
import { restartDaemonFromSettings } from "@/screens/settings/daemon-lifecycle";
import { settingsStyles } from "@/styles/settings";

export function DaemonPasswordCard({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const next = await getDesktopDaemonPasswordConfigured();
        if (!cancelled) setConfigured(next);
      } catch (error: unknown) {
        console.warn("[DaemonPassword] status failed", error);
        if (!cancelled) setConfigured(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const openSheet = useCallback(() => setOpen(true), []);
  const closeSheet = useCallback(() => setOpen(false), []);
  const handlePersisted = useCallback(() => setConfigured(true), []);

  return (
    <View style={settingsStyles.card} testID="daemon-password-card">
      <View style={settingsStyles.row}>
        <View style={settingsStyles.rowContent}>
          <Text style={settingsStyles.rowTitle}>{t("desktop.daemon.password.title")}</Text>
          <Text style={settingsStyles.rowHint}>{t("desktop.daemon.password.hint")}</Text>
        </View>
        <Button
          variant="outline"
          onPress={openSheet}
          disabled={configured === null}
          testID="daemon-password-open"
        >
          {configured ? t("desktop.daemon.password.change") : t("desktop.daemon.password.set")}
        </Button>
      </View>
      {open ? (
        <DaemonPasswordSheet
          serverId={serverId}
          replacing={configured === true}
          onClose={closeSheet}
          onPersisted={handlePersisted}
        />
      ) : null}
    </View>
  );
}

function DaemonPasswordSheet({
  serverId,
  replacing,
  onClose,
  onPersisted,
}: {
  serverId: string;
  replacing: boolean;
  onClose: () => void;
  onPersisted: () => void;
}) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const { setHostPassword } = useHostMutations();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const fieldSize = compact ? "md" : "sm";
  const header = useMemo<SheetHeader>(
    () => ({ title: t("desktop.daemon.password.sheetTitle") }),
    [t],
  );

  const handleClose = useCallback(() => {
    if (saving) return;
    onClose();
  }, [onClose, saving]);

  const toggleVisible = useCallback(() => setVisible((current) => !current), []);

  const handleSave = useCallback(() => {
    const draft = validateDaemonPasswordDraft({ password, confirmation });
    if (!draft.ok) {
      setFormError(
        draft.reason === "empty"
          ? t("desktop.daemon.password.empty")
          : t("desktop.daemon.password.mismatch"),
      );
      return;
    }
    setSaving(true);
    setFormError(null);
    const save = async () => {
      try {
        const result = await applyDesktopDaemonPassword({
          serverId,
          password: draft.password,
          replacing,
          writePassword: setDesktopDaemonPassword,
          setHostPassword,
          readConnection: () => readDaemonPasswordConnection(serverId),
          restart: (client) => restartConnectedDaemon(serverId, client),
        });
        onPersisted();
        if (result === "restarted") {
          onClose();
          return;
        }
        setFormError(t("desktop.daemon.password.restartFailed"));
        setSaving(false);
      } catch (error: unknown) {
        console.error("[DaemonPassword] save failed", error);
        setFormError(t("desktop.daemon.password.failed"));
        setSaving(false);
      }
    };
    void save();
  }, [confirmation, onClose, onPersisted, password, replacing, serverId, setHostPassword, t]);

  const visibilityLabel = visible
    ? t("settings.host.password.hide")
    : t("settings.host.password.show");
  const visibilityToggle = useMemo(
    () => (
      <PressHighlight
        onPress={toggleVisible}
        disabled={saving}
        accessibilityRole="button"
        accessibilityLabel={visibilityLabel}
        testID="daemon-password-visibility"
      >
        <Text style={styles.visibility}>{visibilityLabel}</Text>
      </PressHighlight>
    ),
    [saving, toggleVisible, visibilityLabel],
  );

  return (
    <AdaptiveModalSheet
      header={header}
      visible
      onClose={handleClose}
      testID="daemon-password-sheet"
    >
      <View style={styles.form}>
        <Text style={styles.hint}>{t("desktop.daemon.password.restartHint")}</Text>
        <Field label={t("desktop.daemon.password.newLabel")} trailing={visibilityToggle}>
          <FormTextInput
            size={fieldSize}
            testID="daemon-password-new"
            accessibilityLabel={t("desktop.daemon.password.newLabel")}
            initialValue=""
            onChangeText={setPassword}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry={!visible}
            editable={!saving}
          />
        </Field>
        <Field label={t("desktop.daemon.password.confirmLabel")}>
          <FormTextInput
            size={fieldSize}
            testID="daemon-password-confirm"
            accessibilityLabel={t("desktop.daemon.password.confirmLabel")}
            initialValue=""
            onChangeText={setConfirmation}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry={!visible}
            editable={!saving}
            returnKeyType="go"
            onSubmitEditing={handleSave}
          />
        </Field>
        {formError ? (
          <Text style={styles.error} testID="daemon-password-error">
            {formError}
          </Text>
        ) : null}
        <View style={styles.actions}>
          <Button variant="secondary" onPress={handleClose} disabled={saving}>
            {t("common.actions.cancel")}
          </Button>
          <Button
            variant="default"
            loading={saving}
            onPress={handleSave}
            disabled={saving}
            testID="daemon-password-save"
          >
            {saving ? t("desktop.daemon.password.saving") : t("desktop.daemon.password.save")}
          </Button>
        </View>
      </View>
    </AdaptiveModalSheet>
  );
}

const daemonClients = new WeakMap<DaemonPasswordClient, DaemonClient>();

function readDaemonPasswordConnection(serverId: string): {
  client: DaemonPasswordClient | null;
  online: boolean;
} {
  const snapshot = getHostRuntimeStore().getSnapshot(serverId);
  const daemonClient = snapshot?.client ?? null;
  return {
    online: isHostRuntimeConnected(snapshot),
    client: daemonClient ? wrapDaemonClient(daemonClient) : null,
  };
}

function wrapDaemonClient(daemonClient: DaemonClient): DaemonPasswordClient {
  const wrapped: DaemonPasswordClient = {
    identity: daemonClient,
    getDaemonStatus: async () => ({ pid: (await daemonClient.getDaemonStatus()).pid }),
    getServerId: () => daemonClient.getLastServerInfoMessage()?.serverId ?? "",
    restartServer: (reason) =>
      daemonClient.restartServer(reason, undefined, { killTerminals: false }).then(() => undefined),
  };
  daemonClients.set(wrapped, daemonClient);
  return wrapped;
}

async function restartConnectedDaemon(
  serverId: string,
  client: DaemonPasswordClient,
): Promise<void> {
  const daemonClient = daemonClients.get(client);
  if (!daemonClient) throw new Error("Missing password restart client.");
  await restartDaemonFromSettings(serverId, "settings_daemon_password", {
    restartServer: (reason, options) => daemonClient.restartServer(reason, undefined, options),
    getStatus: async () => ({
      ...(await daemonClient.getDaemonStatus()),
      serverId: daemonClient.getLastServerInfoMessage()?.serverId ?? "",
      version: daemonClient.getLastServerInfoMessage()?.version ?? null,
    }),
  });
}

const styles = StyleSheet.create((theme) => ({
  form: {
    gap: theme.spacing[3],
    paddingBottom: theme.spacing[2],
  },
  hint: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: 18,
  },
  visibility: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  error: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.sm,
    lineHeight: 18,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: theme.spacing[2],
  },
}));
