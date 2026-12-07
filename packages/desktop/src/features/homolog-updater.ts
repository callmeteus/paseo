import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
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
  findDeb(cwd: string): string | null;
  reinstall(debPath: string): Promise<void>;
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
  await deps.npmInstall(checkout);
  await rm(path.join(checkout, "packages", "desktop", "release"), { recursive: true, force: true });
  await deps.buildDesktop(checkout);
  const debPath = deps.findDeb(checkout);
  if (!debPath) {
    return {
      installed: false,
      version: null,
      message: "Desktop build finished without a Linux .deb installer.",
    };
  }
  await deps.reinstall(debPath);
  return {
    installed: true,
    version: null,
    message: "Homolog build installed. Paseo will restart.",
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
