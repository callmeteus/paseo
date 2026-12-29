import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { app } from "electron";
import { UUID } from "builder-util-runtime";
import log from "electron-log/main";
import { autoUpdater } from "electron-updater";
import { resolvePaseoHome } from "@getpaseo/server/daemon-control";
import {
  HOMOLOG_BRANCH,
  HOMOLOG_PASEO_REMOTE,
  readAvailableCommitStamp,
} from "@getpaseo/server/homolog";
import {
  createAppUpdateService,
  type AppUpdateCheckResult,
  type AppUpdateInstallRequest,
  type AppUpdateInstallResult,
  type AppUpdateRuntime,
  type AppUpdateRuntimeConfiguration,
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
import {
  bucketFromStagingUserId,
  rolloutManifestSchema,
  shouldAdmitAppUpdate,
  type AppReleaseChannel,
  type AppUpdateCheckIntent,
} from "./app-update-rollout.js";

export {
  bucketFromStagingUserId,
  rolloutManifestSchema,
  shouldAdmitAppUpdate,
  type AppReleaseChannel,
  type AppUpdateCheckIntent,
  type AppUpdateCheckResult,
  type AppUpdateInstallResult,
};

let cachedStagingUserIdPromise: Promise<string> | null = null;

const UPDATE_CHANNEL_NOT_PUBLISHED_CODE = "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND";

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

function isUpdateChannelNotPublished(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === UPDATE_CHANNEL_NOT_PUBLISHED_CODE
  );
}

export function shouldAdmitToRollout(args: {
  channel: AppReleaseChannel;
  rolloutHours: number | undefined;
  releaseDate: string | undefined;
  now: number;
  bucket: number;
}): boolean {
  return shouldAdmitAppUpdate({ ...args, intent: "automatic" });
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

class ElectronAppUpdateRuntime implements AppUpdateRuntime {
  private configured = false;

  configure(input: AppUpdateRuntimeConfiguration): void {
    autoUpdater.autoDownload = !APP_UPDATES_DISABLED;
    autoUpdater.autoRunAppAfterInstall = true;
    // Paseo revalidates the current manifest before explicitly installing on quit.
    // Electron's built-in handler would install an older download without checking
    // whether a newer release has superseded it.
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowPrerelease =
      input.releaseChannel === "beta" || input.releaseChannel === "homolog";
    autoUpdater.channel = input.releaseChannel === "beta" ? "beta" : "latest";
    autoUpdater.allowDowngrade = false;
    autoUpdater.isUserWithinRollout = async (info) => {
      try {
        return await input.shouldAdmitUpdate(info as RuntimeUpdateInfo);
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
      input.onUpdateAvailable(updateInfo);
    });
    autoUpdater.on("update-downloaded", (info) => {
      const updateInfo = info as RuntimeUpdateInfo;
      updateLifecycleLog.updateDownloaded(updateInfo.version);
      input.onUpdateDownloaded(updateInfo);
    });
    autoUpdater.on("error", (error) => {
      if (isUpdateChannelNotPublished(error)) return;
      input.onError(error);
    });
  }

  async checkForUpdates(): Promise<RuntimeUpdateCheckResult | null> {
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

  quitAndInstall({ targetVersion, isSilent, isForceRunAfter }: AppUpdateInstallRequest): void {
    autoUpdater.autoRunAppAfterInstall = isForceRunAfter;
    updateLifecycleLog.quitAndInstallRequested({
      targetVersion,
      isSilent,
      isForceRunAfter,
    });
    autoUpdater.quitAndInstall(isSilent, isForceRunAfter);
  }
}

const appUpdateService = createAppUpdateService({
  runtime: new ElectronAppUpdateRuntime(),
  isPackaged: () => app.isPackaged,
  now: () => Date.now(),
  bucket: async () => bucketFromStagingUserId(await getStagingUserId()),
  reportCheckError: (error) => {
    console.error("[auto-updater] Failed to check for updates:", error);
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

export async function checkForAppUpdate({
  currentVersion,
  releaseChannel,
  intent,
}: {
  currentVersion: string;
  releaseChannel: AppReleaseChannel;
  intent: AppUpdateCheckIntent;
}): Promise<AppUpdateCheckResult> {
  if (releaseChannel === "homolog") {
    updateLifecycleLog.checkStarted({ currentVersion, releaseChannel, intent });
    try {
      const result = await checkHomologFromGit(currentVersion);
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
