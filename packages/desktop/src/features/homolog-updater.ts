import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import {
  HOMOLOG_BRANCH,
  HOMOLOG_PASEO_REMOTE,
  cloneHomologCheckout,
  fastForwardHomologCheckout,
  homologSrcDirectory,
  parseLsRemoteSha,
  sameCommit,
  shortSha,
  type CommitStamp,
  type HomologGitRunner,
} from "@getpaseo/server/homolog";
import type { AppUpdateCheckResult, AppUpdateInstallResult } from "./app-update-service.js";

export interface HomologUpdateCheckDeps {
  lsRemote(): Promise<string>;
  readStamp(): CommitStamp | null;
  currentVersion: string;
}

export interface HomologUpdateInstallDeps {
  paseoHome: string;
  git: HomologGitRunner;
  fileExists(filePath: string): boolean;
  npmInstall(cwd: string): Promise<void>;
  buildDesktop(cwd: string): Promise<void>;
  findInstaller(cwd: string): string | null;
  reinstall(installerPath: string): Promise<void>;
}

export function homologHasUpdate(input: {
  installedCommit: string | null;
  remoteSha: string | null;
}): boolean {
  if (!input.remoteSha) return false;
  if (!input.installedCommit) return true;
  return !sameCommit(input.installedCommit, input.remoteSha);
}

export async function checkHomologAppUpdate(
  deps: HomologUpdateCheckDeps,
): Promise<AppUpdateCheckResult> {
  const remoteOutput = await deps.lsRemote();
  const remoteSha = parseLsRemoteSha(remoteOutput);
  const stamp = deps.readStamp();
  const hasUpdate = homologHasUpdate({
    installedCommit: stamp?.commit ?? null,
    remoteSha,
  });
  const latest = remoteSha ? shortSha(remoteSha) : deps.currentVersion;
  return {
    hasUpdate,
    readyToInstall: hasUpdate,
    downloading: false,
    currentVersion: deps.currentVersion,
    latestVersion: latest,
    body: hasUpdate ? `develop@${latest}` : null,
    date: stamp?.commitDate ?? null,
    errorMessage: remoteSha ? null : "Could not reach the homolog git remote.",
  };
}

export async function installHomologAppUpdate(
  deps: HomologUpdateInstallDeps,
): Promise<AppUpdateInstallResult> {
  const checkout = homologSrcDirectory(deps.paseoHome);
  const parent = path.dirname(checkout);
  await mkdir(parent, { recursive: true });
  if (!deps.fileExists(path.join(checkout, ".git"))) {
    await cloneHomologCheckout(deps.git, {
      remote: HOMOLOG_PASEO_REMOTE,
      branch: HOMOLOG_BRANCH,
      cwd: checkout,
      parent,
    });
  } else {
    await fastForwardHomologCheckout(deps.git, { cwd: checkout, branch: HOMOLOG_BRANCH });
  }
  await installDependencies(deps, checkout);
  await removePackedOutputDirectory(path.join(checkout, "packages", "desktop", "release"));
  await deps.buildDesktop(checkout);
  const installerPath = deps.findInstaller(checkout);
  if (!installerPath) {
    return {
      installed: false,
      version: null,
      message: "Desktop build finished without an installer.",
    };
  }
  await deps.reinstall(installerPath);
  return {
    installed: true,
    version: null,
    message: "Homolog build installed. Paseo will restart.",
  };
}

// When a patch changes and its package version does not, npm keeps the package with the
// old patch applied and the new patch cannot apply on top. scripts/postinstall-patches.mjs
// then deletes that package and fails, so the second install fetches it clean and patches it.
async function installDependencies(deps: HomologUpdateInstallDeps, cwd: string): Promise<void> {
  try {
    await deps.npmInstall(cwd);
  } catch {
    await deps.npmInstall(cwd);
  }
}

interface PackedOutputRm {
  (directory: string, options: { recursive: true; force: true }): Promise<void>;
}

export interface PackedOutputRuntime {
  electron: string | undefined;
  nodeRm: PackedOutputRm;
  loadOriginalFs: () => unknown;
}

// Electron's fs treats app.asar as a directory. Deleting linux-unpacked/resources
// then throws ENOTEMPTY and leaves the archive in place. original-fs unlinks it.
export async function removePackedOutputDirectory(
  directory: string,
  runtime: PackedOutputRuntime = {
    electron: process.versions.electron,
    nodeRm: rm,
    loadOriginalFs: loadElectronOriginalFs,
  },
): Promise<void> {
  const remove = runtime.electron == null ? runtime.nodeRm : unpatchedRm(runtime.loadOriginalFs());
  await remove(directory, { recursive: true, force: true });
}

function loadElectronOriginalFs(): unknown {
  return createRequire(__filename)("original-fs");
}

function unpatchedRm(loaded: unknown): PackedOutputRm {
  if (typeof loaded !== "object" || loaded === null || !("promises" in loaded)) {
    throw new Error("Electron original-fs does not expose promises.rm.");
  }
  const promises: unknown = loaded.promises;
  if (typeof promises !== "object" || promises === null || !("rm" in promises)) {
    throw new Error("Electron original-fs does not expose promises.rm.");
  }
  const rmFn: unknown = promises.rm;
  if (typeof rmFn !== "function") {
    throw new Error("Electron original-fs does not expose promises.rm.");
  }
  return (directory, options) => {
    const result: unknown = rmFn.call(promises, directory, options);
    return Promise.resolve(result).then(() => undefined);
  };
}

export function findLinuxDeb(checkout: string): string | null {
  const releaseDir = path.join(checkout, "packages", "desktop", "release");
  if (!existsSync(releaseDir)) return null;
  let newest: { filePath: string; mtimeMs: number } | null = null;
  for (const name of readdirSync(releaseDir)) {
    if (!/^Paseo-.*-amd64\.deb$/.test(name)) continue;
    const filePath = path.join(releaseDir, name);
    const mtimeMs = statSync(filePath).mtimeMs;
    if (!newest || mtimeMs > newest.mtimeMs) {
      newest = { filePath, mtimeMs };
    }
  }
  return newest?.filePath ?? null;
}

export function findWindowsInstaller(checkout: string, arch: string): string | null {
  const releaseDir = path.join(checkout, "packages", "desktop", "release");
  if (!existsSync(releaseDir)) return null;
  const pattern = new RegExp(`^Paseo-Setup-.*-${arch}\\.exe$`);
  let newest: { filePath: string; mtimeMs: number } | null = null;
  for (const name of readdirSync(releaseDir)) {
    if (!pattern.test(name)) continue;
    const filePath = path.join(releaseDir, name);
    const mtimeMs = statSync(filePath).mtimeMs;
    if (!newest || mtimeMs > newest.mtimeMs) {
      newest = { filePath, mtimeMs };
    }
  }
  return newest?.filePath ?? null;
}
