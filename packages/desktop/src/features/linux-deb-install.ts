import { existsSync } from "node:fs";

// posix_spawn of the setuid pkexec binary returns ENOENT inside Electron, and
// the UI then says pkexec is missing. A shell execve keeps the password
// dialog's parent alive. cwd is / so a deleted process directory cannot
// turn that spawn into ENOENT either.
const INSTALL_COMMAND = [
  "exec /usr/bin/pkexec /usr/bin/env DEBIAN_FRONTEND=noninteractive",
  '/usr/bin/apt-get install --reinstall -y "$1"',
].join(" ");

// The password dialog sits in front of the build. Five minutes was short
// enough to SIGTERM pkexec while PolicyKit was still waiting.
const INSTALL_TIMEOUT_MS = 20 * 60 * 1000;

const MISSING_PKEXEC =
  "Installing the desktop package needs pkexec so PolicyKit can ask for your password.";
const CONFIRM_DIALOG =
  "PolicyKit did not authorize the install. Confirm the password dialog to update Paseo.";
const DIALOG_TIMED_OUT =
  "The PolicyKit password dialog was still open when the installer stopped waiting. Run the update again and confirm that dialog.";

export interface LinuxDebInstallExecOptions {
  cwd: string;
  timeout: number;
}

export interface LinuxDebInstallExec {
  (command: string, args: readonly string[], options: LinuxDebInstallExecOptions): Promise<unknown>;
}

/**
 * The desktop process has no terminal, so sudo cannot read a password.
 * pkexec asks through the PolicyKit agent already running in the session.
 */
export async function installLinuxDebWithPkexec(
  debPath: string,
  execFile: LinuxDebInstallExec,
  fileExists: (path: string) => boolean = existsSync,
): Promise<void> {
  if (!fileExists("/usr/bin/pkexec")) {
    throw new Error(MISSING_PKEXEC);
  }
  try {
    await execFile("/bin/sh", ["-c", INSTALL_COMMAND, "sh", debPath], {
      cwd: "/",
      timeout: INSTALL_TIMEOUT_MS,
    });
  } catch (error) {
    throw explainLinuxDebInstallError(error);
  }
}

function explainLinuxDebInstallError(error: unknown): Error {
  if (isInstallerTimeout(error)) {
    return new Error(DIALOG_TIMED_OUT, { cause: error });
  }
  if (isAuthorizationFailure(error)) {
    return new Error(CONFIRM_DIALOG, { cause: error });
  }
  if (isEnoent(error)) {
    return new Error("Could not start pkexec to install the desktop package.", { cause: error });
  }
  if (error instanceof Error) {
    const output = commandOutput(error);
    if (output.length > 0 && !error.message.includes(output)) {
      return new Error(`${error.message}\n${output}`, { cause: error });
    }
    return error;
  }
  return new Error("Failed to install the desktop package.");
}

function isInstallerTimeout(error: unknown): boolean {
  return field(error, "killed") === true && field(error, "signal") === "SIGTERM";
}

function isAuthorizationFailure(error: unknown): boolean {
  const output = commandOutput(error);
  if (output.includes("E: ")) return false;
  const code = field(error, "code");
  if (code === 126 || code === 127) return true;
  return (
    output.includes("Not authorized") ||
    output.includes("Request dismissed") ||
    output.includes("No authentication agent found")
  );
}

function isEnoent(error: unknown): boolean {
  return field(error, "code") === "ENOENT";
}

function commandOutput(error: unknown): string {
  const stderr = field(error, "stderr");
  const stdout = field(error, "stdout");
  const parts = [stderr, stdout].filter((part) => typeof part === "string");
  return parts.join("\n").trim();
}

function field(error: unknown, key: string): unknown {
  if (typeof error !== "object" || error === null || !(key in error)) return undefined;
  return Reflect.get(error, key);
}
