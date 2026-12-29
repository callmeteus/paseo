import * as Updates from "expo-updates";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { useStableEvent } from "@/hooks/use-stable-event";
import { OTA_CHANNEL_HEADER, resolveOtaChannel, type OtaChannel } from "@/updates/ota-channels";
import {
  describeRunningUpdate,
  didReturnToForeground,
  isOtaUpdatePendingForChannel,
  otaErrorMessage,
  shouldFetchAfterOtaCheck,
  shouldRecheckOnForeground,
} from "@/updates/ota-update-state";
import type { UseOtaUpdatesReturn } from "@/updates/ota-updates-api";

/**
 * `Updates.channel` is a native module constant snapshotted at launch. After
 * `setUpdateRequestHeadersOverride` the persisted override is the source of
 * truth, but the JS constant only refreshes on the next reload. Keep the
 * in-session selection in memory; do not duplicate it in app storage.
 */
let sessionChannel: OtaChannel | null = null;
const channelListeners = new Set<() => void>();

let actionError: string | null = null;
const errorListeners = new Set<() => void>();

let checkInFlight: Promise<void> | null = null;

function subscribeSessionChannel(listener: () => void): () => void {
  channelListeners.add(listener);
  return () => {
    channelListeners.delete(listener);
  };
}

function getSessionChannel(): OtaChannel {
  if (sessionChannel === null) {
    sessionChannel = resolveOtaChannel(Updates.channel);
  }
  return sessionChannel;
}

function setSessionChannel(channel: OtaChannel): void {
  sessionChannel = channel;
  for (const listener of channelListeners) {
    listener();
  }
}

function subscribeActionError(listener: () => void): () => void {
  errorListeners.add(listener);
  return () => {
    errorListeners.delete(listener);
  };
}

function getActionError(): string | null {
  return actionError;
}

function setActionError(message: string | null): void {
  actionError = message;
  for (const listener of errorListeners) {
    listener();
  }
}

async function checkAndFetchOtaUpdate(): Promise<void> {
  if (checkInFlight) {
    return checkInFlight;
  }

  checkInFlight = (async () => {
    const result = await Updates.checkForUpdateAsync();
    if (shouldFetchAfterOtaCheck(result)) {
      await Updates.fetchUpdateAsync();
    }
  })().finally(() => {
    checkInFlight = null;
  });

  return checkInFlight;
}

async function waitForInFlightOtaCheck(): Promise<void> {
  const pending = checkInFlight;
  if (!pending) {
    return;
  }
  try {
    await pending;
  } catch {
    // The in-flight check used the previous channel headers.
  }
}

async function noop(): Promise<void> {
  return;
}

export function useOtaUpdates(): UseOtaUpdatesReturn {
  const updates = Updates.useUpdates();
  const channel = useSyncExternalStore(
    subscribeSessionChannel,
    getSessionChannel,
    getSessionChannel,
  );
  const thrownError = useSyncExternalStore(subscribeActionError, getActionError, getActionError);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);

  const isEnabled = Updates.isEnabled;
  const lastCheckedAt = updates.lastCheckForUpdateTimeSinceRestart?.getTime() ?? null;
  const nativeError = updates.checkError?.message ?? updates.downloadError?.message ?? null;
  const errorMessage = thrownError ?? nativeError;
  const isUpdatePending = isOtaUpdatePendingForChannel({
    isUpdatePending: updates.isUpdatePending,
    downloadedManifest: updates.downloadedUpdate?.manifest,
    sessionChannel: channel,
  });

  const checkForUpdates = useStableEvent(async () => {
    if (!isEnabled) {
      return;
    }
    setActionError(null);
    try {
      await checkAndFetchOtaUpdate();
    } catch (error) {
      setActionError(otaErrorMessage(error));
    }
  });

  const switchChannel = useStableEvent(async (nextChannel: OtaChannel) => {
    if (!isEnabled || nextChannel === getSessionChannel()) {
      return;
    }

    setActionError(null);
    try {
      Updates.setUpdateRequestHeadersOverride({ [OTA_CHANNEL_HEADER]: nextChannel });
    } catch (error) {
      setActionError(otaErrorMessage(error));
      return;
    }

    setSessionChannel(nextChannel);
    await waitForInFlightOtaCheck();
    try {
      await checkAndFetchOtaUpdate();
    } catch (error) {
      setActionError(otaErrorMessage(error));
    }
  });

  const restartToUpdate = useStableEvent(async () => {
    if (!isEnabled || !isUpdatePending) {
      return;
    }
    setActionError(null);
    try {
      await Updates.reloadAsync();
    } catch (error) {
      setActionError(otaErrorMessage(error));
    }
  });

  const recheckIfStale = useStableEvent(() => {
    if (!isEnabled || updates.isChecking || updates.isDownloading) {
      return;
    }
    if (
      !shouldRecheckOnForeground({
        lastCheckedAt,
        now: Date.now(),
      })
    ) {
      return;
    }
    void checkForUpdates();
  });

  useEffect(() => {
    if (!isEnabled) {
      return undefined;
    }

    const subscription = AppState.addEventListener("change", (nextState) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;
      if (!didReturnToForeground(previousState, nextState)) {
        return;
      }
      recheckIfStale();
    });

    return () => {
      subscription.remove();
    };
  }, [isEnabled, recheckIfStale]);

  if (!isEnabled) {
    return {
      isEnabled: false,
      channel,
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
  }

  return {
    isEnabled: true,
    channel,
    runtimeVersion: Updates.runtimeVersion,
    runningUpdate: describeRunningUpdate({
      isEmbeddedLaunch: updates.currentlyRunning.isEmbeddedLaunch,
      manifest: updates.currentlyRunning.manifest ?? Updates.manifest,
      createdAt: updates.currentlyRunning.createdAt ?? Updates.createdAt,
      fallbackChannel: channel,
    }),
    isChecking: updates.isChecking,
    isDownloading: updates.isDownloading,
    isUpdatePending,
    downloadedUpdateId: isUpdatePending ? (updates.downloadedUpdate?.updateId ?? null) : null,
    isRestarting: updates.isRestarting,
    lastCheckedAt,
    hasCompletedCheck: lastCheckedAt !== null,
    errorMessage,
    checkForUpdates,
    switchChannel,
    restartToUpdate,
  };
}
