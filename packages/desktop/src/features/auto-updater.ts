import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { app, autoUpdater as electronAutoUpdater, BrowserWindow } from "electron";
import { UUID } from "builder-util-runtime";
import log from "electron-log/main";
import { autoUpdater } from "electron-updater";
import { resolvePaseoHome } from "@getpaseo/server/daemon-control";
import {
  HOMOLOG_BRANCH,
  HOMOLOG_PASEO_REMOTE,
  readAvailableCommitStamp,
} from "@getpaseo/server/homolog";
import { loginShellEnv } from "../login-shell-env.js";
import { getDesktopSettingsStore } from "../settings/desktop-settings-electron.js";

import {
  createAppUpdateService,
  type AppUpdateCheckResult,
  type AppUpdateDownloadProgress,
  type AppUpdateInstallLaunchResult,
  type AppUpdateInstallRequest,
  type AppUpdateInstallResult,
  type AppUpdateRuntime,
  type AppUpdateRuntimeConfiguration,
  type RuntimeDownloadProgressInfo,
  type RuntimeUpdateCheckResult,
  type RuntimeUpdateInfo,
} from "./app-update-service.js";
import {
  checkHomologAppUpdate,
  findLinuxDeb,
  findWindowsInstaller,
  installHomologAppUpdate,
} from "./homolog-updater.js";
import { scheduleWindowsInstall } from "./windows-installer.js";
import { installLinuxDebWithPkexec } from "./linux-deb-install.js";
import { configureAppUpdateFeed } from "./app-update-feed.js";
import { createAppUpdatePacing } from "./app-update-pacing.js";
import { rolloutBucket } from "./app-update-rollout.js";
import type { AppReleaseChannel, AppUpdateCheckIntent } from "./app-update-types.js";

export {
  type AppReleaseChannel,
  type AppUpdateCheckIntent,
  type AppUpdateCheckResult,
  type AppUpdateDownloadProgress,
  type AppUpdateInstallResult,
};

let cachedStagingUserIdPromise: Promise<string> | null = null;

const UPDATE_CHANNEL_NOT_PUBLISHED_CODES = new Set([
  "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND",
  "ERR_UPDATER_NO_PUBLISHED_VERSIONS",
]);

interface AppUpdateLogSink {
  info(message: string, details: object): void;
}

interface AppUpdateCheckLogDetails {
  currentVersion: string;
  releaseChannel: AppReleaseChannel;
  intent: AppUpdateCheckIntent;
}

interface AppUpdateCheckCompletedLogDetails extends AppUpdateCheckLogDetails {
  targetVersion: string;
  hasUpdate: boolean;
  readyToInstall: boolean;
  errorMessage: string | null;
}

export function createAppUpdateLifecycleLogger(logger: AppUpdateLogSink) {
  return {
    checkStarted(details: AppUpdateCheckLogDetails): void {
      logger.info("[auto-updater] check started", details);
    },
    checkCompleted(details: AppUpdateCheckCompletedLogDetails): void {
      logger.info("[auto-updater] check completed", details);
    },
    updateAvailable(targetVersion: string): void {
      logger.info("[auto-updater] update available", { targetVersion });
    },
    updateDownloaded(targetVersion: string): void {
      logger.info("[auto-updater] update downloaded", { targetVersion });
    },
    downloadRequested(targetVersion: string): void {
      logger.info("[auto-updater] download requested", { targetVersion });
    },
    quitAndInstallRequested(details: AppUpdateInstallRequest): void {
      logger.info("[auto-updater] quitAndInstall requested", details);
    },
  };
}

const updateLifecycleLog = createAppUpdateLifecycleLogger(log);

export function isUpdateChannelNotPublished(error: unknown): boolean {
  const isErrorObject = typeof error === "object" && error !== null;
  if (!isErrorObject || !("code" in error)) {
    return false;
  }
  const { code } = error;
  return typeof code === "string" && UPDATE_CHANNEL_NOT_PUBLISHED_CODES.has(code);
}

export async function resolveStagingUserId(filePath: string): Promise<string> {
  try {
    const id = (await readFile(filePath, "utf8")).trim();
    if (UUID.check(id)) {
      return id;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn(`[auto-updater] Couldn't read staging user ID, creating a blank one: ${error}`);
    }
  }

  const id = UUID.v5(randomBytes(4096), UUID.OID);

  try {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, id);
  } catch (error) {
    console.warn(`[auto-updater] Couldn't write out staging user ID: ${error}`);
  }

  return id;
}

export function getStagingUserId(): Promise<string> {
  if (cachedStagingUserIdPromise == null) {
    cachedStagingUserIdPromise = resolveStagingUserId(
      path.join(app.getPath("userData"), ".updaterId"),
    );
  }
  return cachedStagingUserIdPromise;
}

export function shouldInstallAppUpdateOnQuit(input: {
  platform: NodeJS.Platform;
  isAppImage: boolean;
}): boolean {
  // AppImage's no-relaunch install path blocks while launching the replacement
  // binary, which can hang after the running file has already been replaced.
  return !(input.platform === "linux" && input.isAppImage);
}

const APP_UPDATE_DOWNLOAD_PROGRESS_EVENT = "paseo:event:app-update-download-progress";
const activeProgressBarWindows = new WeakSet<BrowserWindow>();

// macOS 26 Intel under Electron 44 wedges the main process and leaks gigabytes of
// IOSurfaces in VizCompositorThread when BrowserWindow.setProgressBar() touches the
// Dock tile. In-app download progress still updates via APP_UPDATE_DOWNLOAD_PROGRESS_EVENT.
export function shouldUseWindowProgressBar(platform: NodeJS.Platform): boolean {
  return platform !== "darwin";
}

function resolveProgressBarValue(progress: AppUpdateDownloadProgress | null): number {
  if (progress === null) return -1;
  if (!Number.isFinite(progress.percent)) return 0;
  return Math.max(0, Math.min(1, progress.percent / 100));
}

function broadcastDownloadProgress(progress: AppUpdateDownloadProgress | null): void {
  const normalizedBar = resolveProgressBarValue(progress);
  const useWindowProgressBar = shouldUseWindowProgressBar(process.platform);
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    const shouldUpdateProgressBar =
      useWindowProgressBar && (progress !== null || activeProgressBarWindows.has(win));
    if (shouldUpdateProgressBar) {
      try {
        win.setProgressBar(normalizedBar);
        if (progress === null) {
          activeProgressBarWindows.delete(win);
        } else {
          activeProgressBarWindows.add(win);
        }
      } catch {
        // Progress bar support is optional across desktop environments.
      }
    }
    try {
      win.webContents.send(APP_UPDATE_DOWNLOAD_PROGRESS_EVENT, progress);
    } catch {
      // Window may be tearing down during quitAndInstall.
    }
  }
}

export const MACOS_INSTALL_HANDOFF_TIMEOUT_MS = 2 * 60 * 1000;

export interface QuitAndInstallEventSource {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  removeListener?(event: string, listener: (...args: unknown[]) => void): unknown;
}

function formatLaunchError(error: unknown): string {
  return error instanceof Error && typeof error.message === "string"
    ? error.message
    : String(error);
}

export function runElectronQuitAndInstall({
  platform,
  updater,
  nativeUpdater,
  isSilent,
  isForceRunAfter,
  timeoutMs = MACOS_INSTALL_HANDOFF_TIMEOUT_MS,
}: {
  platform: NodeJS.Platform;
  updater: QuitAndInstallEventSource & {
    quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  };
  nativeUpdater?: QuitAndInstallEventSource;
  isSilent: boolean;
  isForceRunAfter: boolean;
  timeoutMs?: number;
}): Promise<AppUpdateInstallLaunchResult> {
  // Only await macOS Squirrel preparation for explicit Download / Restart Now
  // installs (isForceRunAfter === true). Quit-time installs (isForceRunAfter === false)
  // return immediately so quit-lifecycle owns its separate handoff deadline.
  if (platform !== "darwin" || !isForceRunAfter || typeof nativeUpdater?.on !== "function") {
    let launchError: unknown = null;
    const captureLaunchError = (error: unknown) => {
      launchError ??= error;
    };
    updater.on("error", captureLaunchError);
    try {
      updater.quitAndInstall(isSilent, isForceRunAfter);
    } catch (error) {
      launchError ??= error;
    } finally {
      updater.removeListener?.("error", captureLaunchError);
    }
    if (launchError !== null) {
      return Promise.resolve({ started: false, errorMessage: formatLaunchError(launchError) });
    }
    return Promise.resolve({ started: true });
  }

  // With autoInstallOnAppQuit disabled, electron-updater's MacUpdater starts
  // native Squirrel preparation asynchronously inside quitAndInstall(). Keep
  // the explicit install promise pending until Squirrel hands off to quit, fails,
  // or hits the safety timeout.
  return new Promise<AppUpdateInstallLaunchResult>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      updater.removeListener?.("error", handleError);
      nativeUpdater.removeListener?.("error", handleError);
      nativeUpdater.removeListener?.("update-not-available", handleNotAvailable);
      nativeUpdater.removeListener?.("before-quit-for-update", handleQuitStarted);
    };
    const finish = (result: AppUpdateInstallLaunchResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const handleError = (error: unknown) => {
      finish({ started: false, errorMessage: formatLaunchError(error) });
    };
    const handleNotAvailable = () => {
      finish({ started: false, errorMessage: "Update could not be prepared for installation." });
    };
    const handleQuitStarted = () => {
      finish({ started: true });
    };

    timer = setTimeout(() => {
      finish({
        started: false,
        errorMessage: "Timed out waiting for the update installer to start.",
      });
    }, timeoutMs);

    updater.on("error", handleError);
    nativeUpdater.on("error", handleError);
    nativeUpdater.on("update-not-available", handleNotAvailable);
    nativeUpdater.on("before-quit-for-update", handleQuitStarted);

    try {
      updater.quitAndInstall(isSilent, isForceRunAfter);
    } catch (error) {
      handleError(error);
    }
  });
}

class ElectronAppUpdateRuntime implements AppUpdateRuntime {
  private configured = false;
  private configuration: AppUpdateRuntimeConfiguration | null = null;

  configure(input: AppUpdateRuntimeConfiguration): void {
    this.configuration = input;
    autoUpdater.autoDownload = APP_UPDATES_DISABLED ? false : input.autoDownload;
    autoUpdater.autoRunAppAfterInstall = true;
    // Paseo revalidates the current manifest before explicitly installing on quit.
    // Electron's built-in handler would install an older download without checking
    // whether a newer release has superseded it.
    autoUpdater.autoInstallOnAppQuit = false;
    if (input.releaseChannel === "homolog") {
      autoUpdater.allowPrerelease = true;
      autoUpdater.channel = "latest";
      autoUpdater.allowDowngrade = false;
    } else {
      configureAppUpdateFeed(autoUpdater, input.releaseChannel);
    }
    autoUpdater.isUserWithinRollout = async (info) => {
      try {
        return await (this.configuration?.shouldAdmitUpdate(info as RuntimeUpdateInfo) ?? true);
      } catch {
        return true;
      }
    };

    if (this.configured) return;
    this.configured = true;

    // electron-updater logs every emitted error before consumers can classify it.
    // Paseo reports genuine check, runtime, and install failures through the
    // callbacks below, so leave internal error logging disabled to avoid both
    // duplicate logs and expected missing-channel noise.
    const updaterLogger = autoUpdater.logger;
    autoUpdater.logger = {
      debug: updaterLogger?.debug ? (message) => updaterLogger.debug?.(message) : undefined,
      error: () => undefined,
      info: (message) => updaterLogger?.info(message),
      warn: (message) => updaterLogger?.warn(message),
    };

    autoUpdater.on("update-available", (info) => {
      const updateInfo = info as RuntimeUpdateInfo;
      updateLifecycleLog.updateAvailable(updateInfo.version);
      this.configuration?.onUpdateAvailable(updateInfo);
    });
    autoUpdater.on("download-progress", (progress) => {
      this.configuration?.onDownloadProgress(progress as RuntimeDownloadProgressInfo);
    });
    autoUpdater.on("update-downloaded", (info) => {
      const updateInfo = info as RuntimeUpdateInfo;
      updateLifecycleLog.updateDownloaded(updateInfo.version);
      this.configuration?.onUpdateDownloaded(updateInfo);
    });
    autoUpdater.on("error", (error) => {
      if (isUpdateChannelNotPublished(error)) return;
      this.configuration?.onError(error);
    });
  }

  setAutoDownload(enabled: boolean): void {
    autoUpdater.autoDownload = enabled;
  }

  async checkForUpdates(): Promise<RuntimeUpdateCheckResult | null> {
    // electron-updater reads its cache directory, proxy and install settings from the environment.
    await loginShellEnv.whenReady();
    try {
      const result = await autoUpdater.checkForUpdates();
      if (!result) return null;
      return {
        isUpdateAvailable: result.isUpdateAvailable,
        updateInfo: result.updateInfo as RuntimeUpdateInfo,
      };
    } catch (error) {
      if (isUpdateChannelNotPublished(error)) return null;
      throw error;
    }
  }

  downloadUpdate(targetVersion: string): Promise<unknown> {
    updateLifecycleLog.downloadRequested(targetVersion);
    return autoUpdater.downloadUpdate();
  }

  quitAndInstall({
    targetVersion,
    isSilent,
    isForceRunAfter,
  }: AppUpdateInstallRequest): Promise<AppUpdateInstallLaunchResult> {
    broadcastDownloadProgress(null);
    autoUpdater.autoRunAppAfterInstall = isForceRunAfter;
    updateLifecycleLog.quitAndInstallRequested({
      targetVersion,
      isSilent,
      isForceRunAfter,
    });
    return runElectronQuitAndInstall({
      platform: process.platform,
      updater: autoUpdater,
      nativeUpdater: electronAutoUpdater,
      isSilent,
      isForceRunAfter,
    });
  }
}

const appUpdatePacing = createAppUpdatePacing({
  filePath: () => path.join(app.getPath("userData"), "app-update-pacing.json"),
  currentVersion: () => app.getVersion(),
  now: () => Date.now(),
  reportError: (error) => {
    console.warn("[auto-updater] Update pacing state is unavailable, not pacing updates:", error);
  },
});

const appUpdateService = createAppUpdateService({
  runtime: new ElectronAppUpdateRuntime(),
  isPackaged: () => app.isPackaged,
  now: () => Date.now(),
  bucket: async (version) => rolloutBucket(await getStagingUserId(), version),
  pacing: appUpdatePacing,
  updateMode: async () => (await getDesktopSettingsStore().get()).updates.mode,
  onDownloadProgress: broadcastDownloadProgress,
  reportSettingsError: (error) => {
    console.warn(
      "[auto-updater] Failed to read desktop update mode, defaulting to automatic:",
      error,
    );
  },
  reportCheckError: (error) => {
    console.error("[auto-updater] Failed to check for updates:", error);
  },
  reportAdmissionError: (error) => {
    console.warn("[auto-updater] Failed to place this install in the rollout, admitting:", error);
  },
  reportRuntimeError: (error) => {
    console.error("[auto-updater] Updater event failed:", error);
  },
  reportInstallError: (message) => {
    console.error("[auto-updater] Failed to download/install update:", message);
  },
});

// TEMP: local builds are installed by hand and must never be replaced by an
// upstream release. Remove this flag when the fork tracks git and merges master.
const APP_UPDATES_DISABLED = true;

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

const execFileAsync = promisify(execFile);
const NPM_TIMEOUT_MS = 600_000;
const DESKTOP_BUILD_TIMEOUT_MS = 1_800_000;
const COMMAND_OUTPUT_BUFFER = 20_000_000;

function runNpm(cwd: string, args: readonly string[]): Promise<unknown> {
  if (process.platform === "win32") {
    return execFileAsync(process.env.ComSpec ?? "cmd.exe", ["/d", "/c", `npm ${args.join(" ")}`], {
      cwd,
      timeout: args[0] === "install" ? NPM_TIMEOUT_MS : DESKTOP_BUILD_TIMEOUT_MS,
      maxBuffer: COMMAND_OUTPUT_BUFFER,
      windowsHide: true,
    });
  }
  return execFileAsync("npm", args, {
    cwd,
    timeout: args[0] === "install" ? NPM_TIMEOUT_MS : DESKTOP_BUILD_TIMEOUT_MS,
    maxBuffer: COMMAND_OUTPUT_BUFFER,
  });
}

function desktopBuildArgs(): string[] {
  const args = ["run", "build:desktop", "--", "--publish", "never"];
  if (process.platform === "win32") {
    args.push(process.arch === "arm64" ? "--arm64" : "--x64");
  }
  return args;
}

async function checkHomologFromGit(currentVersion: string): Promise<AppUpdateCheckResult> {
  const { stdout } = await execFileAsync(
    "git",
    ["ls-remote", HOMOLOG_PASEO_REMOTE, `refs/heads/${HOMOLOG_BRANCH}`],
    { timeout: 30_000 },
  );
  return checkHomologAppUpdate({
    currentVersion,
    lsRemote: async () => stdout,
    readStamp: () =>
      readAvailableCommitStamp({
        resourcesPath: process.resourcesPath,
        paseoHome: resolvePaseoHome(process.env),
      }),
  });
}

/**
 * Notes the running version, so the launch that follows an update starts the
 * update cooldown. Call once when the app is ready. Never rejects.
 */
export function startAppUpdatePacing(): Promise<void> {
  if (!app.isPackaged) return Promise.resolve();
  return appUpdatePacing.start();
}

export async function checkForAppUpdate({
  currentVersion,
  releaseChannel,
  intent,
  autoDownload,
}: {
  currentVersion: string;
  releaseChannel: AppReleaseChannel;
  intent: AppUpdateCheckIntent;
  autoDownload?: boolean;
}): Promise<AppUpdateCheckResult> {
  if (releaseChannel === "homolog") {
    updateLifecycleLog.checkStarted({ currentVersion, releaseChannel, intent });
    try {
      const homologResult = await checkHomologFromGit(currentVersion);
      const result = { ...homologResult, downloading: homologResult.downloading ?? false };
      updateLifecycleLog.checkCompleted({
        currentVersion,
        targetVersion: result.latestVersion,
        releaseChannel,
        intent,
        hasUpdate: result.hasUpdate,
        readyToInstall: result.readyToInstall,
        errorMessage: result.errorMessage,
      });
      return result;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const result = {
        hasUpdate: false,
        readyToInstall: false,
        downloading: false,
        currentVersion,
        latestVersion: currentVersion,
        body: null,
        date: null,
        errorMessage,
      };
      updateLifecycleLog.checkCompleted({
        currentVersion,
        targetVersion: currentVersion,
        releaseChannel,
        intent,
        hasUpdate: false,
        readyToInstall: false,
        errorMessage,
      });
      return result;
    }
  }
  if (APP_UPDATES_DISABLED) {
    return {
      hasUpdate: false,
      readyToInstall: false,
      downloading: false,
      currentVersion,
      latestVersion: currentVersion,
      body: null,
      date: null,
      errorMessage: null,
    };
  }
  updateLifecycleLog.checkStarted({ currentVersion, releaseChannel, intent });
  const result = await appUpdateService.checkForAppUpdate({
    currentVersion,
    releaseChannel,
    intent,
    autoDownload,
  });
  updateLifecycleLog.checkCompleted({
    currentVersion,
    targetVersion: result.latestVersion,
    releaseChannel,
    intent,
    hasUpdate: result.hasUpdate,
    readyToInstall: result.readyToInstall,
    errorMessage: result.errorMessage,
  });
  return result;
}

export async function downloadAndInstallUpdate(
  {
    currentVersion,
    releaseChannel,
  }: {
    currentVersion: string;
    releaseChannel: AppReleaseChannel;
  },
  onBeforeQuit?: () => Promise<void>,
): Promise<AppUpdateInstallResult> {
  if (releaseChannel === "homolog") {
    if (process.platform !== "linux" && process.platform !== "win32") {
      return {
        installed: false,
        version: null,
        message: "Homolog auto-update installs on Linux and Windows only.",
      };
    }
    const isWindows = process.platform === "win32";
    const home = resolvePaseoHome(process.env);
    const result = await installHomologAppUpdate({
      paseoHome: home,
      fileExists: existsSync,
      git: {
        async run(command) {
          const { stdout } = await execFileAsync(command.command, [...command.args], {
            cwd: command.cwd,
            timeout: 120_000,
            maxBuffer: 10_000_000,
          });
          return stdout;
        },
      },
      npmInstall: async (cwd) => {
        await runNpm(cwd, ["install"]);
      },
      buildDesktop: async (cwd) => {
        await runNpm(cwd, desktopBuildArgs());
      },
      findInstaller: isWindows ? (cwd) => findWindowsInstaller(cwd, process.arch) : findLinuxDeb,
      reinstall: isWindows
        ? async (installerPath) => {
            scheduleWindowsInstall({
              waitForPid: process.pid,
              installerPath,
              executablePath: process.execPath,
              logPath: path.join(home, "homolog-update.log"),
            });
          }
        : (debPath) =>
            installLinuxDebWithPkexec(debPath, (command, args, options) =>
              execFileAsync(command, [...args], options),
            ),
    });
    if (result.installed) {
      if (onBeforeQuit) await onBeforeQuit();
      if (!isWindows && existsSync("/opt/Paseo/Paseo")) {
        spawn("/opt/Paseo/Paseo", [], { detached: true, stdio: "ignore" }).unref();
      }
      app.quit();
    }
    return result;
  }
  if (APP_UPDATES_DISABLED) {
    return {
      installed: false,
      version: null,
      message: "Updates are disabled in this local build.",
    };
  }
  return appUpdateService.downloadAndInstallUpdate(
    { currentVersion, releaseChannel },
    onBeforeQuit,
  );
}

export async function installAppUpdateOnQuit({
  currentVersion,
  releaseChannel,
  signal,
}: {
  currentVersion: string;
  releaseChannel: AppReleaseChannel;
  signal: AbortSignal;
}): Promise<boolean> {
  if (releaseChannel === "homolog" || APP_UPDATES_DISABLED) {
    return false;
  }
  if (
    !shouldInstallAppUpdateOnQuit({
      platform: process.platform,
      isAppImage: Boolean(process.env.APPIMAGE),
    })
  ) {
    return false;
  }

  return appUpdateService.installUpdateOnQuit({ currentVersion, releaseChannel, signal });
}
