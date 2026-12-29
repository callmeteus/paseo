import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import { preflightHubMcpServers, scrubMcpPreflightText } from "./hub-preflight.js";

const fixture = fileURLToPath(new URL("./hub-preflight-fixture.mjs", import.meta.url));

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => removeTempDir(directory)));
});

describe("preflightHubMcpServers", () => {
  it("starts a stdio server in the requested directory and lists its tools", async () => {
    const directory = await createTempDir("paseo-mcp-preflight-", { cleanup: "manual" });
    directories.push(directory);
    const marker = path.join(directory, "cwd.txt");

    const listed = await preflightHubMcpServers(
      {
        tools: {
          type: "stdio",
          command: process.execPath,
          args: [fixture, marker],
          env: { PREFLIGHT_MARK: "present" },
          cwd: directory,
        },
      },
      "/unused",
    );

    expect(listed).toEqual({ ok: true, tools: { tools: ["alpha"] } });
    expect(await readFile(marker, "utf8")).toBe(directory);
  });

  it("reports a server that does not start and removes secret values from the error", async () => {
    const secret = "preflight-env-secret";
    const listed = await preflightHubMcpServers(
      {
        tools: {
          type: "stdio",
          command: process.execPath,
          args: ["-e", "process.exit(1)"],
          env: { LEAK: secret },
        },
      },
      process.cwd(),
    );

    expect(listed.ok).toBe(false);
    if (listed.ok) return;
    expect(listed.server).toBe("tools");
    expect(listed.detail).not.toContain(secret);
    expect(scrubMcpPreflightText(`closed: ${secret}`, [secret])).toBe("closed: [redacted]");
  });
});
