import { DEFAULT_OTA_CHANNEL } from "@/updates/ota-channels";
import type { UseOtaUpdatesReturn } from "@/updates/ota-updates-api";

async function noop(): Promise<void> {
  return;
}

const DISABLED_OTA_UPDATES: UseOtaUpdatesReturn = {
  isEnabled: false,
  channel: DEFAULT_OTA_CHANNEL,
  runtimeVersion: null,
  runningUpdate: { kind: "embedded" },
  isChecking: false,
  isDownloading: false,
  isUpdatePending: false,
  downloadedUpdateId: null,
  isRestarting: false,
  lastCheckedAt: null,
  hasCompletedCheck: false,
  errorMessage: null,
  checkForUpdates: noop,
  switchChannel: noop,
  restartToUpdate: noop,
};

/** Web and default bundle: the native updates module stays out of this file. */
export function useOtaUpdates(): UseOtaUpdatesReturn {
  return DISABLED_OTA_UPDATES;
}
