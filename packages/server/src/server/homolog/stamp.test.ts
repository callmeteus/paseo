import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseCommitStamp, readCommitStampFile, resolveCommitStampPath } from "./stamp.js";

const directories = new Set<string>();

afterEach(async () => {
  await Promise.all(
    [...directories].map((directory) => rm(directory, { recursive: true, force: true })),
  );
  directories.clear();
});

describe("commit stamp", () => {
  it("parses a stamp and reads it from disk", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "paseo-stamp-"));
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
