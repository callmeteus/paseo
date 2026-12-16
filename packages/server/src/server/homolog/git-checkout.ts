import path from "node:path";

export const HOMOLOG_BRANCH = "develop";
export const HOMOLOG_PASEO_REMOTE = "https://github.com/callmeteus/paseo.git";
export const HOMOLOG_SRC_DIRNAME = "homolog-src";

export function homologSrcDirectory(paseoHome: string): string {
  return path.join(paseoHome, HOMOLOG_SRC_DIRNAME);
}

export interface HomologGitCommand {
  command: string;
  args: readonly string[];
  cwd: string;
}

export interface HomologGitRunner {
  run(command: HomologGitCommand): Promise<string>;
}

export function shortSha(sha: string): string {
  return sha.trim().toLowerCase().slice(0, 7);
}

export function sameCommit(left: string, right: string): boolean {
  const a = left.trim().toLowerCase();
  const b = right.trim().toLowerCase();
  if (a.length === 0 || b.length === 0) return false;
  const n = Math.min(a.length, b.length);
  return a.slice(0, n) === b.slice(0, n);
}

export function parseLsRemoteSha(output: string): string | null {
  const sha = output.trim().split(/\s+/)[0];
  if (!sha || !/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  return sha;
}

export async function lsRemoteSha(
  runner: HomologGitRunner,
  remote: string,
  ref: string,
): Promise<string | null> {
  const output = await runner.run({
    command: "git",
    args: ["ls-remote", remote, ref],
    cwd: process.cwd(),
  });
  return parseLsRemoteSha(output);
}

export async function localHeadSha(runner: HomologGitRunner, cwd: string): Promise<string | null> {
  const output = await runner.run({
    command: "git",
    args: ["rev-parse", "HEAD"],
    cwd,
  });
  const sha = output.trim();
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha : null;
}

export async function localCommitDate(
  runner: HomologGitRunner,
  cwd: string,
): Promise<string | null> {
  const output = await runner.run({
    command: "git",
    args: ["log", "-1", "--format=%cI"],
    cwd,
  });
  const value = output.trim();
  return value.length > 0 ? value : null;
}

// npm install rewrites package-lock.json in this managed checkout. Those edits
// are build residue, so the next update drops them and still fast-forwards.
async function discardWorktree(runner: HomologGitRunner, cwd: string): Promise<void> {
  const status = await runner.run({
    command: "git",
    args: ["status", "--porcelain"],
    cwd,
  });
  if (status.trim().length === 0) return;
  await runner.run({ command: "git", args: ["reset", "--hard"], cwd });
  await runner.run({ command: "git", args: ["clean", "-fd"], cwd });
}

export async function cloneHomologCheckout(
  runner: HomologGitRunner,
  input: { remote: string; branch: string; cwd: string; parent: string },
): Promise<void> {
  await runner.run({
    command: "git",
    args: ["clone", "--branch", input.branch, "--", input.remote, input.cwd],
    cwd: input.parent,
  });
}

export async function currentBranchName(
  runner: HomologGitRunner,
  cwd: string,
): Promise<string | null> {
  const name = (
    await runner.run({ command: "git", args: ["rev-parse", "--abbrev-ref", "HEAD"], cwd })
  ).trim();
  if (!name || name === "HEAD") return null;
  return name;
}

export async function updateHomologCheckoutIfNeeded(
  runner: HomologGitRunner,
  input: { cwd: string; branch: string },
): Promise<{ changed: boolean; sha: string }> {
  const before = await localHeadSha(runner, input.cwd);
  const after = await fastForwardHomologCheckout(runner, input);
  return {
    changed: before === null || !sameCommit(before, after),
    sha: after,
  };
}

export async function fastForwardHomologCheckout(
  runner: HomologGitRunner,
  input: { cwd: string; branch: string },
): Promise<string> {
  await discardWorktree(runner, input.cwd);
  await runner.run({
    command: "git",
    args: ["checkout", input.branch],
    cwd: input.cwd,
  });
  // The update check offers this commit. Fetch that object instead of merging
  // origin/<branch>, which can still name an older fetch.
  const remoteSha = parseLsRemoteSha(
    await runner.run({
      command: "git",
      args: ["ls-remote", "origin", `refs/heads/${input.branch}`],
      cwd: input.cwd,
    }),
  );
  if (!remoteSha) {
    throw new Error(`Could not read origin/${input.branch} for ${input.cwd}.`);
  }
  const before = await localHeadSha(runner, input.cwd);
  if (!before || !sameCommit(before, remoteSha)) {
    await runner.run({
      command: "git",
      args: ["fetch", "origin", remoteSha],
      cwd: input.cwd,
    });
    await runner.run({
      command: "git",
      args: ["merge", "--ff-only", "FETCH_HEAD"],
      cwd: input.cwd,
    });
  }
  const after = await localHeadSha(runner, input.cwd);
  if (!after || !sameCommit(after, remoteSha)) {
    throw new Error(
      `Homolog checkout at ${input.cwd} is ${after ?? "missing"}, origin/${input.branch} is ${remoteSha}.`,
    );
  }
  return after;
}
