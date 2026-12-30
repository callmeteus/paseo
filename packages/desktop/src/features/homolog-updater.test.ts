import { existsSync, utimesSync } from "node:fs";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkHomologAppUpdate,
  findLinuxDeb,
  findWindowsInstaller,
  homologHasUpdate,
  installHomologAppUpdate,
  removePackedOutputDirectory,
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
      downloading: false,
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
      findInstaller: (cwd) => findLinuxDeb(cwd),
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
      findInstaller: (cwd) => findLinuxDeb(cwd),
      reinstall: async (debPath) => {
        installed = debPath;
      },
    });

    expect(installed).toMatch(/Paseo-0\.17\.0-beta\.1-amd64\.deb$/);
    expect(result.installed).toBe(true);
  });

  it("removes the previous unpacked app, including app.asar, before building", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "paseo-homolog-old-asar-"));
    directories.add(home);
    const asarPath = path.join(
      home,
      "homolog-src",
      "packages",
      "desktop",
      "release",
      "linux-unpacked",
      "resources",
      "app.asar",
    );
    await mkdir(path.dirname(asarPath), { recursive: true });
    await writeFile(asarPath, "archive");
    let asarPresentAtBuild = true;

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
        asarPresentAtBuild = existsSync(
          path.join(
            cwd,
            "packages",
            "desktop",
            "release",
            "linux-unpacked",
            "resources",
            "app.asar",
          ),
        );
        const releaseDir = path.join(cwd, "packages", "desktop", "release");
        await mkdir(releaseDir, { recursive: true });
        await writeFile(path.join(releaseDir, "Paseo-0.17.0-beta.1-amd64.deb"), "new");
      },
      findInstaller: (cwd) => findLinuxDeb(cwd),
      reinstall: async () => undefined,
    });

    expect(asarPresentAtBuild).toBe(false);
    expect(result.installed).toBe(true);
  });

  it("runs npm install again when the first run removed packages whose patches changed", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "paseo-homolog-npm-retry-"));
    directories.add(home);
    let npmRuns = 0;

    const result = await installHomologAppUpdate({
      paseoHome: home,
      fileExists: () => false,
      git: {
        async run() {
          return "";
        },
      },
      npmInstall: async () => {
        npmRuns += 1;
        if (npmRuns === 1) {
          throw new Error("postinstall-patches: removed node_modules/mermaid");
        }
      },
      buildDesktop: async (cwd) => {
        const releaseDir = path.join(cwd, "packages", "desktop", "release");
        await mkdir(releaseDir, { recursive: true });
        await writeFile(path.join(releaseDir, "Paseo-0.17.0-beta.1-amd64.deb"), "new");
      },
      findInstaller: (cwd) => findLinuxDeb(cwd),
      reinstall: async () => undefined,
    });

    expect(npmRuns).toBe(2);
    expect(result.installed).toBe(true);
  });

  it("fails with the second npm install error when the retry fails too", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "paseo-homolog-npm-fail-"));
    directories.add(home);
    let npmRuns = 0;
    let built = false;

    await expect(
      installHomologAppUpdate({
        paseoHome: home,
        fileExists: () => false,
        git: {
          async run() {
            return "";
          },
        },
        npmInstall: async () => {
          npmRuns += 1;
          throw new Error(`npm install failed (run ${npmRuns})`);
        },
        buildDesktop: async () => {
          built = true;
        },
        findInstaller: () => null,
        reinstall: async () => undefined,
      }),
    ).rejects.toThrow("npm install failed (run 2)");
    expect(npmRuns).toBe(2);
    expect(built).toBe(false);
  });
});

describe("removePackedOutputDirectory", () => {
  it("deletes linux-unpacked/resources when it contains app.asar", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-homolog-asar-"));
    directories.add(root);
    const resources = path.join(root, "linux-unpacked", "resources");
    await mkdir(resources, { recursive: true });
    await writeFile(path.join(resources, "app.asar"), "archive");

    await removePackedOutputDirectory(root);

    expect(existsSync(root)).toBe(false);
  });

  it("uses the unpatched filesystem inside Electron", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-homolog-electron-asar-"));
    directories.add(root);
    const resources = path.join(root, "linux-unpacked", "resources");
    await mkdir(resources, { recursive: true });
    const asarPath = path.join(resources, "app.asar");
    await writeFile(asarPath, "archive");
    const patchedMessage = `ENOTEMPTY: directory not empty, rmdir '${resources}'`;

    await removePackedOutputDirectory(root, {
      electron: "44.2.0",
      nodeRm: async () => {
        throw Object.assign(new Error(patchedMessage), { code: "ENOTEMPTY" });
      },
      loadOriginalFs: () => ({
        promises: {
          rm: (directory: string) => rm(directory, { recursive: true, force: true }),
        },
      }),
    });

    expect(existsSync(asarPath)).toBe(false);
    expect(existsSync(root)).toBe(false);
  });
});

describe("findWindowsInstaller", () => {
  it("picks the newest Windows installer for the current architecture", async () => {
    const checkout = await mkdtemp(path.join(os.tmpdir(), "paseo-homolog-win-"));
    directories.add(checkout);
    const releaseDir = path.join(checkout, "packages", "desktop", "release");
    await mkdir(releaseDir, { recursive: true });
    const x64 = path.join(releaseDir, "Paseo-Setup-0.17.0-beta.1-x64.exe");
    const arm64 = path.join(releaseDir, "Paseo-Setup-0.17.0-beta.1-arm64.exe");
    const olderX64 = path.join(releaseDir, "Paseo-Setup-0.16.0-x64.exe");
    await writeFile(x64, "x64");
    await writeFile(arm64, "arm64");
    await writeFile(olderX64, "old");
    const now = Date.now() / 1000;
    utimesSync(olderX64, now - 60, now - 60);
    utimesSync(x64, now, now);
    utimesSync(arm64, now + 60, now + 60);

    expect(findWindowsInstaller(checkout, "x64")).toBe(x64);
    expect(findWindowsInstaller(checkout, "arm64")).toBe(arm64);
    expect(findWindowsInstaller(checkout, "ia32")).toBeNull();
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
