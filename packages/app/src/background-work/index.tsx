import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { ComposerTrackPill, ComposerTrackRow } from "@/composer/tracks";
import { LiveElapsed } from "@/components/message";
import { Button } from "@/components/ui/button";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import type {
  PaseoAgentBackgroundWorkItem,
  PaseoAgentBackgroundWorkOutput,
} from "@getpaseo/client";
import type { AgentBackgroundWorkSummary } from "@getpaseo/protocol/messages";
import { createHostBackgroundWorkModel } from "./host";
import {
  backgroundWorkCount,
  backgroundWorkText,
  consoleOutputText,
  listedBackgroundWork,
} from "./presentation";
export { createHostBackgroundWorkModel } from "./host";

const OUTPUT_POLL_MS = 2000;

function kindKey(kind: string): "shell" | "monitor" | "heartbeat" | "other" {
  if (kind === "shell" || kind === "monitor" || kind === "heartbeat") return kind;
  return "other";
}

export function BackgroundWorkTrack({
  targetKey,
  model,
  summary,
  bucket,
}: {
  targetKey?: string;
  model: ReturnType<typeof createHostBackgroundWorkModel>;
  summary: AgentBackgroundWorkSummary | undefined;
  /**
   * `running` while the agent's turn runs; `waiting` once only its counted background work is
   * alive; `null` when nothing listed is running.
   */
  bucket: "running" | "waiting" | null;
}) {
  const { t } = useTranslation();
  const { items, status, stops } = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );
  const listed = items && listedBackgroundWork(items);
  const missing = Object.values(stops ?? {}).filter(
    (entry) => !items?.some((item) => item.stopToken === entry.item.stopToken),
  );
  const rows = [...(listed ?? []), ...missing.map((entry) => entry.item)];
  const visibleCount = backgroundWorkCount({ listed, status, summary }) || rows.length;
  if (visibleCount === 0) return null;
  return (
    <ComposerTrackPill
      targetKey={targetKey}
      testID="background-work"
      panelTitle={t("message.backgroundWork.title")}
      segments={[
        {
          bucket,
          text:
            visibleCount === 1
              ? t("message.backgroundWork.pillOne")
              : t("message.backgroundWork.pillMany", { count: visibleCount }),
        },
      ]}
    >
      {status === "loading" || status === "stale" ? (
        <ComposerTrackRow>
          <Text style={styles.facts}>{t("message.backgroundWork.waiting")}</Text>
        </ComposerTrackRow>
      ) : null}
      {status === "error" ? (
        <>
          <ComposerTrackRow>
            <Text style={styles.facts}>{t("message.backgroundWork.error")}</Text>
          </ComposerTrackRow>
          <ComposerTrackRow
            onPress={model.retry}
            closeOnSelect={false}
            accessibilityLabel={t("message.backgroundWork.retry")}
          >
            <Text style={styles.title}>{t("message.backgroundWork.retry")}</Text>
          </ComposerTrackRow>
        </>
      ) : null}
      {rows.map((item) => (
        <BackgroundWorkRow
          key={item.stopToken ?? item.id}
          item={item}
          model={model}
          live={Boolean(items?.some((entry) => entry.stopToken === item.stopToken))}
          ready={status === "ready"}
          stopStatus={stops?.[item.stopToken ?? ""]?.status}
        />
      ))}
    </ComposerTrackPill>
  );
}

function BackgroundWorkRow({
  item,
  model,
  live,
  ready,
  stopStatus,
}: {
  item: PaseoAgentBackgroundWorkItem;
  model: ReturnType<typeof createHostBackgroundWorkModel>;
  live: boolean;
  ready: boolean;
  stopStatus?: "pending" | "error";
}) {
  const { t } = useTranslation();
  const kind = t(`message.backgroundWork.${kindKey(item.kind)}`);
  const stop = useCallback(() => {
    void model.stopItem(item);
  }, [model, item]);
  const dismiss = useCallback(
    () => model.dismissStop(item.stopToken ?? ""),
    [model, item.stopToken],
  );
  let detail = t("message.backgroundWork.notRunning");
  if (stopStatus === "pending") detail = t("message.backgroundWork.stopping");
  const { title, command } = backgroundWorkText(item, kind);
  const action = item.canStop && ready && live;
  const label =
    stopStatus === "pending"
      ? t("message.backgroundWork.stopping")
      : t("message.backgroundWork.stop");
  const [expanded, setExpanded] = useState(false);
  const [output, setOutput] = useState<PaseoAgentBackgroundWorkOutput | null>(null);
  const [outputError, setOutputError] = useState<string | null>(null);
  const [loadingOutput, setLoadingOutput] = useState(false);
  const toggleExpanded = useCallback(() => setExpanded((current) => !current), []);
  let renderedOutput = "";
  if (output) {
    renderedOutput =
      output.output.trim().length > 0
        ? consoleOutputText(output.output)
        : t("message.backgroundWork.outputEmpty");
  }

  useEffect(() => {
    if (!expanded) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const next = await model.getOutput(item);
        if (cancelled) return;
        setOutput(next);
        setOutputError(null);
        setLoadingOutput(false);
      } catch (error) {
        if (cancelled) return;
        setOutputError(
          error instanceof Error && error.message
            ? error.message
            : t("message.backgroundWork.outputError"),
        );
        setLoadingOutput(false);
      }
      if (!cancelled && live) {
        timer = setTimeout(() => void load(), OUTPUT_POLL_MS);
      }
    };
    setLoadingOutput(true);
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [expanded, item, live, model, t]);

  return (
    <>
      <ComposerTrackRow accessibilityLabel={title} closeOnSelect={false} onPress={toggleExpanded}>
        <View style={styles.row}>
          <Text style={styles.title}>{title}</Text>
          {command ? <Text style={styles.facts}>{command}</Text> : null}
          <Text style={styles.facts}>
            {kind} ·{" "}
            {live ? (
              <LiveElapsed startedAt={new Date(item.startedAt)} active style={styles.facts} />
            ) : (
              detail
            )}
          </Text>
          {stopStatus === "error" ? (
            <Text style={styles.facts}>{t("message.backgroundWork.stopError")}</Text>
          ) : null}
        </View>
        {action ? (
          <Button
            variant="ghost"
            size="sm"
            accessibilityLabel={`${t("message.backgroundWork.stop")} ${title}`}
            disabled={stopStatus === "pending"}
            onPress={stop}
          >
            {label}
          </Button>
        ) : null}
        {!live && stopStatus === "error" ? (
          <Button variant="ghost" size="sm" onPress={dismiss}>
            {t("message.backgroundWork.dismiss")}
          </Button>
        ) : null}
      </ComposerTrackRow>
      {expanded ? (
        <View style={styles.output} dataSet={CODE_SURFACE_DATASET} testID="background-work-output">
          <Text style={styles.outputLabel}>{t("message.backgroundWork.output")}</Text>
          {loadingOutput && !output ? (
            <Text style={styles.facts}>{t("message.backgroundWork.outputLoading")}</Text>
          ) : null}
          {outputError ? <Text style={styles.facts}>{outputError}</Text> : null}
          {!outputError && output ? (
            <>
              <Text style={styles.outputText} selectable>
                {renderedOutput}
              </Text>
              {output.truncated ? (
                <Text style={styles.facts}>{t("message.backgroundWork.outputTruncated")}</Text>
              ) : null}
            </>
          ) : null}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: { flexGrow: 1, flexShrink: 1, flexBasis: "auto", minWidth: 0 },
  title: { fontSize: theme.fontSize.base, color: theme.colors.foreground },
  facts: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  output: {
    marginHorizontal: theme.spacing[1],
    marginBottom: theme.spacing[1],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    gap: theme.spacing[1],
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.surface1,
  },
  outputLabel: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  outputText: {
    fontSize: theme.fontSize.sm,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
}));
