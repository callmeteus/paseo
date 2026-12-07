import { utimesSync } from "node:fs";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkHomologAppUpdate,
  findLinuxDeb,
  homologHasUpdate,
  installHomologAppUpdate,
} from "./homolog-updater";

const directories = new Set<string>();

afterEach(async () => {
  await Promise.all(
    [...directories].map((directory) => rm(directory, { recursive: true, force: true })),
  );
  directories.clear();
});

describe("homologHasUpdate", () => {
  it("treats a missing stamp as behind origin", () => {
    expect(
      homologHasUpdate({
        installedCommit: null,
        remoteSha: "abcdef1234567890abcdef1234567890abcdef12",
      }),
    ).toBe(true);
  });

  it("ignores a matching short SHA", () => {
    expect(
      homologHasUpdate({
        installedCommit: "abcdef1",
        remoteSha: "abcdef1234567890abcdef1234567890abcdef12",
      }),
    ).toBe(false);
  });
});

describe("checkHomologAppUpdate", () => {
  it("reports the remote develop SHA when the stamp is behind", async () => {
    const result = await checkHomologAppUpdate({
      currentVersion: "0.17.0-beta.1",
      lsRemote: async () => "bbbbbbbccccccccccccccccccccccccccccccccc\trefs/heads/develop\n",
      readStamp: () => ({
        commit: "aaaaaaa111111111111111111111111111111111",
        commitDate: "2026-11-01T00:00:00Z",
      }),
    });

    expect(result).toEqual({
      hasUpdate: true,
      readyToInstall: true,
      currentVersion: "0.17.0-beta.1",
      latestVersion: "bbbbbbb",
      body: "develop@bbbbbbb",
      date: "2026-11-01T00:00:00Z",
      errorMessage: null,
    });
  });

  it("reports a remote error when ls-remote is empty", async () => {
    const result = await checkHomologAppUpdate({
      currentVersion: "0.17.0-beta.1",
      lsRemote: async () => "",
      readStamp: () => null,
    });

    expect(result.hasUpdate).toBe(false);
    expect(result.errorMessage).toBe("Could not reach the homolog git remote.");
  });
});

describe("installHomologAppUpdate", () => {
  it("clones, builds, and reinstalls the newest amd64 deb", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "paseo-homolog-install-"));
    directories.add(home);
    const gitCommands: string[] = [];
    let installed: string | null = null;

    const result = await installHomologAppUpdate({
      paseoHome: home,
      fileExists: () => false,
      git: {
        async run(command) {
          gitCommands.push(`${command.command} ${command.args.join(" ")}`);
          return "";
        },
      },
      npmInstall: async () => undefined,
      buildDesktop: async (cwd) => {
        const releaseDir = path.join(cwd, "packages", "desktop", "release");
        await mkdir(releaseDir, { recursive: true });
        await writeFile(path.join(releaseDir, "Paseo-0.17.0-beta.1-amd64.deb"), "deb");
      },
      findDeb: (cwd) => findLinuxDeb(cwd),
      reinstall: async (debPath) => {
        installed = debPath;
      },
    });

    expect(gitCommands[0]).toContain("clone --branch develop");
    expect(installed).toMatch(/Paseo-0\.17\.0-beta\.1-amd64\.deb$/);
    expect(result.installed).toBe(true);
  });

  it("installs the deb the build just wrote, not an older installer left beside it", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "paseo-homolog-stale-deb-"));
    directories.add(home);
    const releaseDir = path.join(home, "homolog-src", "packages", "desktop", "release");
    await mkdir(releaseDir, { recursive: true });
    await writeFile(path.join(releaseDir, "Paseo-9.9.9-amd64.deb"), "old");
    let installed: string | null = null;

    const result = await installHomologAppUpdate({
      paseoHome: home,
      fileExists: () => false,
      git: {
        async run() {
          return "";
        },
      },
      npmInstall: async () => undefined,
      buildDesktop: async (cwd) => {
        const built = path.join(cwd, "packages", "desktop", "release");
        await mkdir(built, { recursive: true });
        await writeFile(path.join(built, "Paseo-0.17.0-beta.1-amd64.deb"), "new");
      },
      findDeb: (cwd) => findLinuxDeb(cwd),
      reinstall: async (debPath) => {
        installed = debPath;
      },
    });

    expect(installed).toMatch(/Paseo-0\.17\.0-beta\.1-amd64\.deb$/);
    expect(result.installed).toBe(true);
  });
});

describe("findLinuxDeb", () => {
  it("picks the newest file when an older installer sorts later by name", async () => {
    const checkout = await mkdtemp(path.join(os.tmpdir(), "paseo-homolog-debs-"));
    directories.add(checkout);
    const releaseDir = path.join(checkout, "packages", "desktop", "release");
    await mkdir(releaseDir, { recursive: true });
    const older = path.join(releaseDir, "Paseo-9.9.9-amd64.deb");
    const newer = path.join(releaseDir, "Paseo-0.17.0-beta.1-amd64.deb");
    await writeFile(older, "old");
    await writeFile(newer, "new");
    const now = Date.now() / 1000;
    utimesSync(older, now - 60, now - 60);
    utimesSync(newer, now, now);

    expect(findLinuxDeb(checkout)).toBe(newer);
  });
});
