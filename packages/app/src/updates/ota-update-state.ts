import type { OtaChannel } from "@/updates/ota-channels";

export const OTA_FOREGROUND_RECHECK_MS = 30 * 60 * 1000;

export interface PaseoUpdateExtra {
  channel: string;
  commit: string;
  commitShort: string;
  branch: string;
  publishedAt: string;
}

export type RunningUpdateDescription =
  | { kind: "embedded" }
  | { kind: "ota"; channel: string; commitShort: string; publishedAt: string };

export type OtaUpdatesHint = "ready" | "downloading" | "up-to-date";

export type AppVisibilityState = "active" | "background" | "inactive" | "unknown" | "extension";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function readPaseoUpdateExtra(manifest: unknown): PaseoUpdateExtra | null {
  if (!isRecord(manifest) || !isRecord(manifest.extra) || !isRecord(manifest.extra.paseo)) {
    return null;
  }

  const paseo = manifest.extra.paseo;
  const channel = readNonEmptyString(paseo.channel);
  const commit = readNonEmptyString(paseo.commit);
  const commitShort = readNonEmptyString(paseo.commitShort);
  const branch = readNonEmptyString(paseo.branch);
  const publishedAt = readNonEmptyString(paseo.publishedAt);
  if (!channel || !commit || !commitShort || !branch || !publishedAt) {
    return null;
  }

  return { channel, commit, commitShort, branch, publishedAt };
}

export function describeRunningUpdate(input: {
  isEmbeddedLaunch: boolean;
  manifest: unknown;
  createdAt: Date | null;
  fallbackChannel: OtaChannel;
}): RunningUpdateDescription {
  if (input.isEmbeddedLaunch) {
    return { kind: "embedded" };
  }

  const extra = readPaseoUpdateExtra(input.manifest);
  if (extra) {
    return {
      kind: "ota",
      channel: extra.channel,
      commitShort: extra.commitShort,
      publishedAt: extra.publishedAt,
    };
  }

  return {
    kind: "ota",
    channel: input.fallbackChannel,
    commitShort: "",
    publishedAt: input.createdAt?.toISOString() ?? "",
  };
}

export function formatOtaPublishedAt(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatRunningUpdateLabel(
  description: RunningUpdateDescription,
  input: { embeddedLabel: string; formatDate: (iso: string) => string },
): string {
  if (description.kind === "embedded") {
    return input.embeddedLabel;
  }

  const parts = [description.channel];
  if (description.commitShort) {
    parts.push(description.commitShort);
  }
  if (description.publishedAt) {
    parts.push(input.formatDate(description.publishedAt));
  }
  return parts.join(" · ");
}

export function shouldRecheckOnForeground(input: {
  lastCheckedAt: number | null;
  now: number;
  throttleMs?: number;
}): boolean {
  if (input.lastCheckedAt === null) {
    return true;
  }
  const throttleMs = input.throttleMs ?? OTA_FOREGROUND_RECHECK_MS;
  return input.now - input.lastCheckedAt >= throttleMs;
}

export function didReturnToForeground(
  previous: AppVisibilityState,
  next: AppVisibilityState,
): boolean {
  return previous !== "active" && next === "active";
}

export function shouldFetchAfterOtaCheck(result: {
  isAvailable: boolean;
  isRollBackToEmbedded: boolean;
}): boolean {
  return result.isAvailable || result.isRollBackToEmbedded;
}

export function isOtaUpdatePendingForChannel(input: {
  isUpdatePending: boolean;
  downloadedManifest: unknown;
  sessionChannel: OtaChannel;
}): boolean {
  if (!input.isUpdatePending) {
    return false;
  }
  const extra = readPaseoUpdateExtra(input.downloadedManifest);
  return extra?.channel === input.sessionChannel;
}

export function shortenOtaRuntimeVersion(runtimeVersion: string | null): string | null {
  if (!runtimeVersion) {
    return null;
  }
  const trimmed = runtimeVersion.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed.slice(0, 7);
}

export function resolveOtaUpdatesHint(input: {
  isUpdatePending: boolean;
  isDownloading: boolean;
  hasCompletedCheck: boolean;
  errorMessage: string | null;
}): OtaUpdatesHint | null {
  if (input.isUpdatePending) {
    return "ready";
  }
  if (input.isDownloading) {
    return "downloading";
  }
  if (input.errorMessage) {
    return null;
  }
  if (input.hasCompletedCheck) {
    return "up-to-date";
  }
  return null;
}

export function otaUpdateCalloutDismissalKey(downloadedUpdateId: string | null): string {
  return `ota-update:${downloadedUpdateId ?? "unknown"}`;
}

export function otaErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    if (message.length > 0) {
      return message;
    }
  }
  return String(error);
}
