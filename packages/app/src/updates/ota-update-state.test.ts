import { describe, expect, it } from "vitest";
import {
  describeRunningUpdate,
  didReturnToForeground,
  formatOtaPublishedAt,
  formatRunningUpdateLabel,
  isOtaUpdatePendingForChannel,
  OTA_FOREGROUND_RECHECK_MS,
  otaErrorMessage,
  otaUpdateCalloutDismissalKey,
  readPaseoUpdateExtra,
  resolveOtaUpdatesHint,
  shortenOtaRuntimeVersion,
  shouldFetchAfterOtaCheck,
  shouldRecheckOnForeground,
} from "./ota-update-state";

const paseoManifest = {
  extra: {
    paseo: {
      channel: "nightly",
      commit: "abcdef1234567890",
      commitShort: "abcdef1",
      branch: "develop",
      publishedAt: "2026-12-28T15:04:05.000Z",
    },
  },
};

describe("readPaseoUpdateExtra", () => {
  it("reads extra.paseo from a published update manifest", () => {
    expect(readPaseoUpdateExtra(paseoManifest)).toEqual(paseoManifest.extra.paseo);
  });

  it("returns null when extra.paseo is missing or incomplete", () => {
    expect(readPaseoUpdateExtra({})).toBeNull();
    expect(readPaseoUpdateExtra({ extra: {} })).toBeNull();
    expect(
      readPaseoUpdateExtra({
        extra: { paseo: { channel: "stable", commitShort: "abc" } },
      }),
    ).toBeNull();
  });
});

describe("describeRunningUpdate", () => {
  it("describes an embedded launch without reading the manifest", () => {
    expect(
      describeRunningUpdate({
        isEmbeddedLaunch: true,
        manifest: paseoManifest,
        createdAt: new Date("2026-12-28T15:04:05.000Z"),
        fallbackChannel: "homolog",
      }),
    ).toEqual({ kind: "embedded" });
  });

  it("describes an OTA launch from extra.paseo", () => {
    expect(
      describeRunningUpdate({
        isEmbeddedLaunch: false,
        manifest: paseoManifest,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        fallbackChannel: "homolog",
      }),
    ).toEqual({
      kind: "ota",
      channel: "nightly",
      commitShort: "abcdef1",
      publishedAt: "2026-12-28T15:04:05.000Z",
    });
  });

  it("falls back to the request channel and createdAt when extra.paseo is absent", () => {
    expect(
      describeRunningUpdate({
        isEmbeddedLaunch: false,
        manifest: {},
        createdAt: new Date("2026-12-28T15:04:05.000Z"),
        fallbackChannel: "stable",
      }),
    ).toEqual({
      kind: "ota",
      channel: "stable",
      commitShort: "",
      publishedAt: "2026-12-28T15:04:05.000Z",
    });
  });
});

describe("formatRunningUpdateLabel", () => {
  it("labels an embedded APK and an OTA identity", () => {
    expect(
      formatRunningUpdateLabel(
        { kind: "embedded" },
        { embeddedLabel: "Embedded in the APK", formatDate: (iso) => iso },
      ),
    ).toBe("Embedded in the APK");

    expect(
      formatRunningUpdateLabel(
        {
          kind: "ota",
          channel: "homolog",
          commitShort: "abcdef1",
          publishedAt: "2026-12-28T15:04:05.000Z",
        },
        {
          embeddedLabel: "Embedded in the APK",
          formatDate: () => "28 Dec 2026",
        },
      ),
    ).toBe("homolog · abcdef1 · 28 Dec 2026");
  });
});

describe("formatOtaPublishedAt", () => {
  it("formats a valid ISO timestamp in UTC", () => {
    expect(formatOtaPublishedAt("2026-12-28T15:04:05.000Z", "en")).toBe("Dec 28, 2026");
  });

  it("returns the original string when the timestamp is invalid", () => {
    expect(formatOtaPublishedAt("not-a-date", "en")).toBe("not-a-date");
  });
});

describe("shouldRecheckOnForeground", () => {
  const now = 1_700_000_000_000;

  it("rechecks when no check has been recorded yet", () => {
    expect(shouldRecheckOnForeground({ lastCheckedAt: null, now })).toBe(true);
  });

  it("skips a recheck inside the 30 minute window", () => {
    expect(
      shouldRecheckOnForeground({
        lastCheckedAt: now - OTA_FOREGROUND_RECHECK_MS + 1,
        now,
      }),
    ).toBe(false);
  });

  it("rechecks once the last check is at least 30 minutes old", () => {
    expect(
      shouldRecheckOnForeground({
        lastCheckedAt: now - OTA_FOREGROUND_RECHECK_MS,
        now,
      }),
    ).toBe(true);
  });
});

describe("didReturnToForeground", () => {
  it("is true only when the app becomes active again", () => {
    expect(didReturnToForeground("background", "active")).toBe(true);
    expect(didReturnToForeground("inactive", "active")).toBe(true);
    expect(didReturnToForeground("active", "active")).toBe(false);
    expect(didReturnToForeground("active", "background")).toBe(false);
  });
});

describe("isOtaUpdatePendingForChannel", () => {
  it("is pending only when the downloaded update belongs to the session channel", () => {
    expect(
      isOtaUpdatePendingForChannel({
        isUpdatePending: true,
        downloadedManifest: paseoManifest,
        sessionChannel: "nightly",
      }),
    ).toBe(true);
    expect(
      isOtaUpdatePendingForChannel({
        isUpdatePending: true,
        downloadedManifest: paseoManifest,
        sessionChannel: "stable",
      }),
    ).toBe(false);
  });

  it("is not pending when expo reports none, or when the manifest has no paseo channel", () => {
    expect(
      isOtaUpdatePendingForChannel({
        isUpdatePending: false,
        downloadedManifest: paseoManifest,
        sessionChannel: "nightly",
      }),
    ).toBe(false);
    expect(
      isOtaUpdatePendingForChannel({
        isUpdatePending: true,
        downloadedManifest: {},
        sessionChannel: "nightly",
      }),
    ).toBe(false);
  });
});

describe("shortenOtaRuntimeVersion", () => {
  it("keeps the first seven characters of the APK runtime", () => {
    expect(shortenOtaRuntimeVersion("84fb0759c0ffee")).toBe("84fb075");
  });

  it("returns null when the runtime is missing", () => {
    expect(shortenOtaRuntimeVersion(null)).toBeNull();
    expect(shortenOtaRuntimeVersion("   ")).toBeNull();
  });
});

describe("shouldFetchAfterOtaCheck", () => {
  it("fetches a new update or a rollback to the embedded bundle", () => {
    expect(shouldFetchAfterOtaCheck({ isAvailable: true, isRollBackToEmbedded: false })).toBe(true);
    expect(shouldFetchAfterOtaCheck({ isAvailable: false, isRollBackToEmbedded: true })).toBe(true);
    expect(shouldFetchAfterOtaCheck({ isAvailable: false, isRollBackToEmbedded: false })).toBe(
      false,
    );
  });
});

describe("resolveOtaUpdatesHint", () => {
  it("prefers ready, then downloading, then up to date after a completed check", () => {
    expect(
      resolveOtaUpdatesHint({
        isUpdatePending: true,
        isDownloading: true,
        hasCompletedCheck: true,
        errorMessage: "boom",
      }),
    ).toBe("ready");
    expect(
      resolveOtaUpdatesHint({
        isUpdatePending: false,
        isDownloading: true,
        hasCompletedCheck: true,
        errorMessage: null,
      }),
    ).toBe("downloading");
    expect(
      resolveOtaUpdatesHint({
        isUpdatePending: false,
        isDownloading: false,
        hasCompletedCheck: true,
        errorMessage: null,
      }),
    ).toBe("up-to-date");
  });

  it("hides up to date when a check failed or has not run", () => {
    expect(
      resolveOtaUpdatesHint({
        isUpdatePending: false,
        isDownloading: false,
        hasCompletedCheck: true,
        errorMessage: "network",
      }),
    ).toBeNull();
    expect(
      resolveOtaUpdatesHint({
        isUpdatePending: false,
        isDownloading: false,
        hasCompletedCheck: false,
        errorMessage: null,
      }),
    ).toBeNull();
  });
});

describe("otaUpdateCalloutDismissalKey", () => {
  it("includes the downloaded update id so a later update can show again", () => {
    expect(otaUpdateCalloutDismissalKey("11111111-1111-1111-1111-111111111111")).toBe(
      "ota-update:11111111-1111-1111-1111-111111111111",
    );
    expect(otaUpdateCalloutDismissalKey("22222222-2222-2222-2222-222222222222")).toBe(
      "ota-update:22222222-2222-2222-2222-222222222222",
    );
  });

  it("falls back to unknown when the downloaded update has no id", () => {
    expect(otaUpdateCalloutDismissalKey(null)).toBe("ota-update:unknown");
  });
});

describe("otaErrorMessage", () => {
  it("reads Error messages and stringifies other values", () => {
    expect(otaErrorMessage(new Error("  download failed  "))).toBe("download failed");
    expect(otaErrorMessage("offline")).toBe("offline");
  });
});
