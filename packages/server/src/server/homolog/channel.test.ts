import { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import { isHomologChannel, resolveHomologUpdateChannel } from "./channel.js";

const directories = new Set<string>();

afterEach(async () => {
  await Promise.all([...directories].map((directory) => removeTempDir(directory)));
  directories.clear();
});

describe("resolveHomologUpdateChannel", () => {
  it("prefers env over config.json", async () => {
    const home = await createTempDir("paseo-homolog-channel-", { cleanup: "manual" });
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
    const home = await createTempDir("paseo-homolog-config-", { cleanup: "manual" });
    directories.add(home);
    await writeFile(
      path.join(home, "config.json"),
      JSON.stringify({ version: 1, updates: { channel: "homolog" } }),
    );

    expect(resolveHomologUpdateChannel({ env: {}, paseoHome: home })).toBe("homolog");
    expect(resolveHomologUpdateChannel({ env: {} })).toBe("stable");
  });
});
