/* eslint-disable paseo/no-sync-io -- merge: pre-existing synchronous IO */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shortSha } from "./homolog/git-checkout.js";
import { readAvailableCommitStamp } from "./homolog/stamp.js";

export interface PaseoCommitInfo {
  commit: string | null;
  mainCommit: string | null;
  commitDate: string | null;
}

const GIT_TIMEOUT_MS = 5_000;
const EMPTY_COMMIT_INFO: PaseoCommitInfo = {
  commit: null,
  mainCommit: null,
  commitDate: null,
};

function gitOutput(cwd: string, args: readonly string[]): string | null {
  try {
    const output = execFileSync("git", [...args], {
      cwd,
      encoding: "utf8",
      timeout: GIT_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return output.trim() || null;
  } catch {
    return null;
  }
}

function resolveSourceRoot(): string | null {
  let directory = path.dirname(fileURLToPath(import.meta.url));
  while (true) {
    if (existsSync(path.join(directory, ".git"))) {
      return directory;
    }
    const parent = path.dirname(directory);
    if (parent === directory) {
      return null;
    }
    directory = parent;
  }
}

function remoteTrackingHead(root: string): string | null {
  const develop = gitOutput(root, ["ls-remote", "origin", "refs/heads/develop"]);
  const main = gitOutput(root, ["ls-remote", "origin", "refs/heads/main"]);
  const line = develop || main;
  const sha = line?.split(/\s+/)[0];
  return sha ? shortSha(sha) : null;
}

function fromGitCheckout(root: string): PaseoCommitInfo {
  const commit = gitOutput(root, ["rev-parse", "HEAD"]);
  return {
    commit: commit ? shortSha(commit) : null,
    mainCommit: remoteTrackingHead(root),
    commitDate: gitOutput(root, ["log", "-1", "--format=%cI"]),
  };
}

function fromStamp(): PaseoCommitInfo | null {
  const resourcesPath =
    "resourcesPath" in process && typeof process.resourcesPath === "string"
      ? process.resourcesPath
      : undefined;
  const stamp = readAvailableCommitStamp({
    resourcesPath,
    paseoHome: process.env.PASEO_HOME,
  });
  if (!stamp) return null;
  return {
    commit: shortSha(stamp.commit),
    mainCommit: null,
    commitDate: stamp.commitDate,
  };
}

let cached: PaseoCommitInfo | null = null;

/**
 * Commit identity for the running daemon. Packaged homolog installs read the
 * stamp written at build time; source checkouts read git.
 */
export function getPaseoCommitInfo(): PaseoCommitInfo {
  if (cached) {
    return cached;
  }
  const root = resolveSourceRoot();
  if (root) {
    cached = fromGitCheckout(root);
    return cached;
  }
  cached = fromStamp() ?? EMPTY_COMMIT_INFO;
  return cached;
}

export function resetPaseoCommitInfoCache(): void {
  cached = null;
}
