import type { OtaChannel } from "@/updates/ota-channels";
import type { RunningUpdateDescription } from "@/updates/ota-update-state";

export interface UseOtaUpdatesReturn {
  isEnabled: boolean;
  channel: OtaChannel;
  runtimeVersion: string | null;
  runningUpdate: RunningUpdateDescription;
  isChecking: boolean;
  isDownloading: boolean;
  isUpdatePending: boolean;
  downloadedUpdateId: string | null;
  isRestarting: boolean;
  lastCheckedAt: number | null;
  hasCompletedCheck: boolean;
  errorMessage: string | null;
  checkForUpdates: () => Promise<void>;
  switchChannel: (channel: OtaChannel) => Promise<void>;
  restartToUpdate: () => Promise<void>;
}
