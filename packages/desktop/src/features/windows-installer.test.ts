import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChildProcess } from "node:child_process";
import {
  buildWindowsInstallScript,
  scheduleWindowsInstall,
  type ScheduleWindowsInstallInput,
} from "./windows-installer";

const input: ScheduleWindowsInstallInput = {
  waitForPid: 4242,
  installerPath: "C:\\Users\\gio\\AppData\\Local\\paseo update\\Paseo-Setup-0.17.0-x64.exe",
  executablePath: "C:\\Program Files\\Paseo\\Paseo.exe",
  logPath: "C:\\Users\\gio\\.paseo\\homolog-update.log",
};

describe("buildWindowsInstallScript", () => {
  it("waits for the Paseo process, runs the installer silently and relaunches", () => {
    const script = buildWindowsInstallScript(input);
    expect(script).toContain("Wait-Process -Id 4242 -Timeout 600");
    expect(script).toContain(
      "Start-Process -FilePath 'C:\\Users\\gio\\AppData\\Local\\paseo update\\Paseo-Setup-0.17.0-x64.exe' -ArgumentList '/S' -Wait -PassThru",
    );
    expect(script).toContain(
      "Start-Process -FilePath 'C:\\Program Files\\Paseo\\Paseo.exe' | Out-Null",
    );
    expect(script).toContain("$log = 'C:\\Users\\gio\\.paseo\\homolog-update.log'");
    // A missing pid means Paseo already exited: the install still proceeds.
    expect(script).toContain("Log ('pid already gone')");
  });

  it("escapes single quotes in paths", () => {
    const script = buildWindowsInstallScript({
      ...input,
      installerPath: "C:\\gio's setups\\Paseo-Setup.exe",
    });
    expect(script).toContain("Start-Process -FilePath 'C:\\gio''s setups\\Paseo-Setup.exe'");
  });
});

describe("scheduleWindowsInstall", () => {
  let dir: string;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("spawns a detached encoded helper and records the schedule in the log", () => {
    dir = mkdtempSync(path.join(tmpdir(), "windows-installer-"));
    const logPath = path.join(dir, "homolog-update.log");
    const unref = vi.fn();
    const spawnProcess = vi.fn(() => ({ unref }) as unknown as ChildProcess);

    scheduleWindowsInstall(
      { ...input, logPath },
      spawnProcess as unknown as typeof import("node:child_process").spawn,
    );

    expect(spawnProcess).toHaveBeenCalledTimes(1);
    const [command, args, options] = spawnProcess.mock.calls[0] as unknown as [
      string,
      string[],
      { detached: boolean; stdio: string; windowsHide: boolean },
    ];
    expect(command).toBe("powershell.exe");
    expect(args).toContain("-EncodedCommand");
    expect(args.at(-1)).toBeTruthy();
    const decoded = Buffer.from(args.at(-1) ?? "", "base64").toString("utf16le");
    expect(decoded).toBe(buildWindowsInstallScript({ ...input, logPath }));
    expect(options).toEqual({ detached: true, stdio: "ignore", windowsHide: true });
    expect(unref).toHaveBeenCalledTimes(1);
    expect(readFileSync(logPath, "utf8")).toContain(
      `scheduled windows install from ${input.installerPath}`,
    );
  });
});
