function isEnoent(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

/**
 * The desktop process has no terminal, so sudo cannot read a password.
 * pkexec asks through the PolicyKit agent already running in the session.
 */
export async function installLinuxDebWithPkexec(
  debPath: string,
  execFile: (command: string, args: readonly string[]) => Promise<unknown>,
): Promise<void> {
  try {
    await execFile("/usr/bin/pkexec", [
      "/usr/bin/env",
      "DEBIAN_FRONTEND=noninteractive",
      "/usr/bin/apt-get",
      "install",
      "--reinstall",
      "-y",
      debPath,
    ]);
  } catch (error) {
    if (isEnoent(error)) {
      throw new Error(
        "Installing the desktop package needs pkexec so PolicyKit can ask for your password.",
        { cause: error },
      );
    }
    throw error;
  }
}
