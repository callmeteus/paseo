import { describe, expect, it, vi } from "vitest";
import { installLinuxDebWithPkexec } from "./linux-deb-install";

describe("installLinuxDebWithPkexec", () => {
  it("asks PolicyKit to reinstall the deb", async () => {
    const execFile = vi.fn(async () => undefined);

    await installLinuxDebWithPkexec(
      "/home/gio/.paseo/homolog-src/packages/desktop/release/Paseo-0.17.0-beta.1-amd64.deb",
      execFile,
    );

    expect(execFile).toHaveBeenCalledWith("/usr/bin/pkexec", [
      "/usr/bin/env",
      "DEBIAN_FRONTEND=noninteractive",
      "/usr/bin/apt-get",
      "install",
      "--reinstall",
      "-y",
      "/home/gio/.paseo/homolog-src/packages/desktop/release/Paseo-0.17.0-beta.1-amd64.deb",
    ]);
  });

  it("explains a missing pkexec instead of falling back to sudo", async () => {
    const execFile = vi.fn(async () => {
      throw Object.assign(new Error("spawn /usr/bin/pkexec ENOENT"), { code: "ENOENT" });
    });

    await expect(installLinuxDebWithPkexec("/tmp/Paseo.deb", execFile)).rejects.toThrow(
      "Installing the desktop package needs pkexec so PolicyKit can ask for your password.",
    );
  });

  it("keeps a PolicyKit failure", async () => {
    const failure = Object.assign(new Error("Command failed: /usr/bin/pkexec"), { code: 126 });
    const execFile = vi.fn(async () => {
      throw failure;
    });

    await expect(installLinuxDebWithPkexec("/tmp/Paseo.deb", execFile)).rejects.toBe(failure);
  });
});
