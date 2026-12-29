import { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import { parseCommitStamp, readCommitStampFile, resolveCommitStampPath } from "./stamp.js";

const directories = new Set<string>();

afterEach(async () => {
  await Promise.all([...directories].map((directory) => removeTempDir(directory)));
  directories.clear();
});

describe("commit stamp", () => {
  it("parses a stamp and reads it from disk", async () => {
    const directory = await createTempDir("paseo-stamp-", { cleanup: "manual" });
    directories.add(directory);
    const filePath = path.join(directory, "commit-stamp.json");
    await writeFile(
      filePath,
      JSON.stringify({
        commit: "abcdef1234567890abcdef1234567890abcdef12",
        commitDate: "2026-11-30T18:00:00+00:00",
      }),
    );

    expect(readCommitStampFile(filePath)).toEqual({
      commit: "abcdef1234567890abcdef1234567890abcdef12",
      commitDate: "2026-11-30T18:00:00+00:00",
    });
    expect(parseCommitStamp({ commit: "short" })).toBeNull();
    expect(resolveCommitStampPath({ resourcesPath: "/opt/Paseo/resources" })).toBe(
      "/opt/Paseo/resources/commit-stamp.json",
    );
  });
});
