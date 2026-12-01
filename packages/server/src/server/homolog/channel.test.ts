import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isHomologChannel, resolveHomologUpdateChannel } from "./channel.js";

const directories = new Set<string>();

afterEach(async () => {
  await Promise.all(
    [...directories].map((directory) => rm(directory, { recursive: true, force: true })),
  );
  directories.clear();
});

describe("resolveHomologUpdateChannel", () => {
  it("prefers env over config.json", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "paseo-homolog-channel-"));
    directories.add(home);
    await writeFile(
      path.join(home, "config.json"),
      JSON.stringify({ version: 1, updates: { channel: "beta" } }),
    );

    expect(
      resolveHomologUpdateChannel({
        env: { PASEO_UPDATE_CHANNEL: "homolog" },
        paseoHome: home,
      }),
    ).toBe("homolog");
    expect(isHomologChannel({ env: { PASEO_UPDATE_CHANNEL: "homolog" }, paseoHome: home })).toBe(
      true,
    );
  });

  it("reads updates.channel from config.json when env is unset", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "paseo-homolog-config-"));
    directories.add(home);
    await writeFile(
      path.join(home, "config.json"),
      JSON.stringify({ version: 1, updates: { channel: "homolog" } }),
    );

    expect(resolveHomologUpdateChannel({ env: {}, paseoHome: home })).toBe("homolog");
    expect(resolveHomologUpdateChannel({ env: {} })).toBe("stable");
  });
});
