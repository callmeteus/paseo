import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import {
  cloneHomologCheckout,
  fastForwardHomologCheckout,
  localCommitDate,
  localHeadSha,
  parseLsRemoteSha,
  sameCommit,
  shortSha,
  type HomologGitCommand,
  type HomologGitRunner,
} from "./git-checkout.js";

const directories = new Set<string>();

afterEach(async () => {
  await Promise.all([...directories].map((directory) => removeTempDir(directory)));
  directories.clear();
});

async function tempDir(label: string): Promise<string> {
  const directory = await createTempDir(`paseo-homolog-${label}-`, { cleanup: "manual" });
  directories.add(directory);
  return directory;
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", [...args], { cwd, encoding: "utf8" }).trim();
}

async function initRepo(root: string): Promise<void> {
  git(root, ["init", "-b", "develop"]);
  git(root, ["config", "user.email", "homolog@test"]);
  git(root, ["config", "user.name", "Homolog Test"]);
}

const runner: HomologGitRunner = {
  async run(command: HomologGitCommand): Promise<string> {
    return git(command.cwd, command.args);
  },
};

describe("commit identity", () => {
  it("treats a short SHA as the same commit as its full SHA", () => {
    const full = "abcdef1234567890abcdef1234567890abcdef12";
    expect(sameCommit(full, shortSha(full))).toBe(true);
    expect(sameCommit(shortSha(full), full)).toBe(true);
    expect(sameCommit(full, "aaaaaaa")).toBe(false);
  });

  it("reads the SHA from ls-remote output", () => {
    expect(parseLsRemoteSha("abcdef1234567890abcdef1234567890abcdef12\trefs/heads/develop\n")).toBe(
      "abcdef1234567890abcdef1234567890abcdef12",
    );
    expect(parseLsRemoteSha("")).toBeNull();
  });
});

describe("fastForwardHomologCheckout", () => {
  it("fast-forwards a clone to a new origin commit and records its date", async () => {
    const origin = await tempDir("origin");
    await initRepo(origin);
    await writeFile(path.join(origin, "README"), "one\n");
    git(origin, ["add", "README"]);
    git(origin, ["commit", "-m", "one"]);
    const first = git(origin, ["rev-parse", "HEAD"]);

    const parent = await tempDir("parent");
    const checkout = path.join(parent, "src");
    await cloneHomologCheckout(runner, {
      remote: origin,
      branch: "develop",
      cwd: checkout,
      parent,
    });
    expect(await localHeadSha(runner, checkout)).toBe(first);

    await writeFile(path.join(origin, "README"), "two\n");
    git(origin, ["add", "README"]);
    git(origin, ["commit", "-m", "two"]);
    await writeFile(path.join(origin, "README"), "three\n");
    git(origin, ["add", "README"]);
    git(origin, ["commit", "-m", "three"]);
    await writeFile(path.join(origin, "README"), "four\n");
    git(origin, ["add", "README"]);
    git(origin, ["commit", "-m", "four"]);
    const tip = git(origin, ["rev-parse", "HEAD"]);

    expect(await fastForwardHomologCheckout(runner, { cwd: checkout, branch: "develop" })).toBe(
      tip,
    );
    expect(await localCommitDate(runner, checkout)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("fetches the commit ls-remote advertises when the checkout is behind", async () => {
    const old = "a".repeat(40);
    const tip = "c".repeat(40);
    let head = old;
    const commands: string[][] = [];
    const scripted: HomologGitRunner = {
      async run(command) {
        commands.push([...command.args]);
        const args = command.args.join(" ");
        if (args === "status --porcelain") return "";
        if (args === "checkout develop") return "";
        if (args === "ls-remote origin refs/heads/develop") {
          return `${tip}\trefs/heads/develop\n`;
        }
        if (args === "rev-parse HEAD") return `${head}\n`;
        if (args === `fetch origin ${tip}`) return "";
        if (args === "merge --ff-only FETCH_HEAD") {
          head = tip;
          return "";
        }
        throw new Error(`unexpected git ${args}`);
      },
    };

    await expect(
      fastForwardHomologCheckout(scripted, { cwd: "/src", branch: "develop" }),
    ).resolves.toBe(tip);
    expect(commands).toEqual([
      ["status", "--porcelain"],
      ["checkout", "develop"],
      ["ls-remote", "origin", "refs/heads/develop"],
      ["rev-parse", "HEAD"],
      ["fetch", "origin", tip],
      ["merge", "--ff-only", "FETCH_HEAD"],
      ["rev-parse", "HEAD"],
    ]);
  });

  it("drops local edits and untracked files, then fast-forwards to origin", async () => {
    const origin = await tempDir("dirty-origin");
    await initRepo(origin);
    await writeFile(path.join(origin, "README"), "one\n");
    git(origin, ["add", "README"]);
    git(origin, ["commit", "-m", "one"]);

    const parent = await tempDir("dirty-parent");
    const checkout = path.join(parent, "src");
    await cloneHomologCheckout(runner, {
      remote: origin,
      branch: "develop",
      cwd: checkout,
      parent,
    });
    await writeFile(path.join(checkout, "README"), "local\n");
    await writeFile(path.join(checkout, "scratch.txt"), "residue\n");
    await writeFile(path.join(origin, "README"), "two\n");
    git(origin, ["add", "README"]);
    git(origin, ["commit", "-m", "two"]);
    const tip = git(origin, ["rev-parse", "HEAD"]);

    expect(await fastForwardHomologCheckout(runner, { cwd: checkout, branch: "develop" })).toBe(
      tip,
    );
    expect(await readFile(path.join(checkout, "README"), "utf8")).toBe("two\n");
    expect(existsSync(path.join(checkout, "scratch.txt"))).toBe(false);
  });
});
