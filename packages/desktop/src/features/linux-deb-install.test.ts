import { describe, expect, it, vi } from "vitest";
import { installLinuxDebWithPkexec, type LinuxDebInstallExec } from "./linux-deb-install";

const debPath =
  "/home/gio/.paseo/homolog-src/packages/desktop/release/Paseo-0.17.0-beta.1-amd64.deb";

describe("installLinuxDebWithPkexec", () => {
  it("asks PolicyKit through a shell so the password dialog stays up", async () => {
    const execFile = vi.fn<LinuxDebInstallExec>(async () => undefined);

    await installLinuxDebWithPkexec(debPath, execFile, () => true);

    expect(execFile).toHaveBeenCalledWith(
      "/bin/sh",
      [
        "-c",
        'exec /usr/bin/pkexec /usr/bin/env DEBIAN_FRONTEND=noninteractive /usr/bin/apt-get install --reinstall -y "$1"',
        "sh",
        debPath,
      ],
      { cwd: "/", timeout: 20 * 60 * 1000 },
    );
  });

  it("explains a missing pkexec instead of spawning", async () => {
    const execFile = vi.fn<LinuxDebInstallExec>(async () => undefined);

    await expect(
      installLinuxDebWithPkexec("/tmp/Paseo.deb", execFile, () => false),
    ).rejects.toThrow(
      "Installing the desktop package needs pkexec so PolicyKit can ask for your password.",
    );
    expect(execFile).not.toHaveBeenCalled();
  });

  it("says when the installer closed the password dialog", async () => {
    const execFile = vi.fn<LinuxDebInstallExec>(async () => {
      throw Object.assign(new Error("Command failed: /bin/sh -c exec /usr/bin/pkexec"), {
        code: null,
        killed: true,
        signal: "SIGTERM",
        stderr: "",
        stdout: "",
      });
    });

    await expect(installLinuxDebWithPkexec("/tmp/Paseo.deb", execFile, () => true)).rejects.toThrow(
      "The PolicyKit password dialog was still open when the installer stopped waiting. Run the update again and confirm that dialog.",
    );
  });

  it("says when PolicyKit refuses the install", async () => {
    const execFile = vi.fn<LinuxDebInstallExec>(async () => {
      throw Object.assign(new Error("Command failed: /bin/sh"), {
        code: 126,
        killed: false,
        signal: null,
        stderr: "",
        stdout: "",
      });
    });

    await expect(installLinuxDebWithPkexec("/tmp/Paseo.deb", execFile, () => true)).rejects.toThrow(
      "PolicyKit did not authorize the install. Confirm the password dialog to update Paseo.",
    );
  });

  it("keeps apt's own failure", async () => {
    const failure = Object.assign(new Error("Command failed: /bin/sh"), {
      code: 100,
      stderr: "E: Unable to locate package Paseo\n",
      stdout: "",
    });
    const execFile = vi.fn<LinuxDebInstallExec>(async () => {
      throw failure;
    });

    await expect(installLinuxDebWithPkexec("/tmp/Paseo.deb", execFile, () => true)).rejects.toThrow(
      "E: Unable to locate package Paseo",
    );
  });
});
