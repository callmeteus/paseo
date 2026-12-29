import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { Buffer } from "node:buffer";

/**
 * The NSIS setup cannot replace the executable it is still running from, so the
 * install must happen after the desktop process is gone. The desktop has no
 * terminal for a UAC prompt it could answer itself, and `app.quit()` is already
 * underway when this runs, so a detached PowerShell helper takes over: it waits
 * for Paseo to exit, runs the installer silently, and relaunches the app.
 * Progress and failures land in the log file.
 */

/** The password-free silent install only starts after Paseo is gone; the user may keep the app open for a while. */
const WAIT_FOR_EXIT_TIMEOUT_SECONDS = 600;

export interface ScheduleWindowsInstallInput {
  /** The Paseo process the installer is replacing. */
  waitForPid: number;
  installerPath: string;
  executablePath: string;
  logPath: string;
}

function quote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * The PowerShell script the detached helper runs. Kept as a function so tests
 * can assert on the exact instructions instead of a spawn's private argument.
 */
export function buildWindowsInstallScript(input: ScheduleWindowsInstallInput): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    `$log = ${quote(input.logPath)}`,
    'function Log($message) { Add-Content -Path $log -Value ("{0:yyyy-MM-ddTHH:mm:ssK} {1}" -f (Get-Date), $message) }',
    `Log ('waiting for pid ${input.waitForPid} to exit')`,
    "try {",
    `  if (Get-Process -Id ${input.waitForPid} -ErrorAction SilentlyContinue) {`,
    `    Wait-Process -Id ${input.waitForPid} -Timeout ${WAIT_FOR_EXIT_TIMEOUT_SECONDS} -ErrorAction Stop`,
    "  } else {",
    "    Log ('pid already gone')",
    "  }",
    "  Log ('starting the installer')",
    `  $installer = Start-Process -FilePath ${quote(input.installerPath)} -ArgumentList '/S' -Wait -PassThru`,
    "  Log ('installer exit code ' + $installer.ExitCode)",
    "  if ($installer.ExitCode -ne 0) { throw ('installer exit code ' + $installer.ExitCode) }",
    "  Log ('relaunching Paseo')",
    `  Start-Process -FilePath ${quote(input.executablePath)} | Out-Null`,
    "  Log ('relaunched')",
    "} catch {",
    "  Log ('windows install failed: ' + $_)",
    "}",
  ].join("\n");
}

/**
 * Hands the NSIS setup to the detached helper and returns immediately; the
 * caller is inside `app.quit()`. A log line records the scheduling here because
 * everything after it happens in a process that outlives this one.
 */
export function scheduleWindowsInstall(
  input: ScheduleWindowsInstallInput,
  spawnProcess: typeof spawn = spawn,
): void {
  // The helper must outlive this process, so it is detached with an ignored
  // stdio and released from the parent's process group.
  const child = spawnProcess(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-EncodedCommand",
      Buffer.from(buildWindowsInstallScript(input), "utf16le").toString("base64"),
    ],
    { detached: true, stdio: "ignore", windowsHide: true },
  );
  child.unref();
  try {
    appendFileSync(
      input.logPath,
      `${new Date().toISOString()} scheduled windows install from ${input.installerPath}\n`,
    );
  } catch {
    // An unwritable log must not stop the install; the helper logs on its own.
  }
}
