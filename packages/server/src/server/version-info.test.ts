import { afterEach, describe, expect, it } from "vitest";
import { getPaseoCommitInfo, resetPaseoCommitInfoCache } from "./version-info.js";

afterEach(() => {
  resetPaseoCommitInfoCache();
});

describe("getPaseoCommitInfo", () => {
  it("reports this checkout's short SHA and committer date", () => {
    const info = getPaseoCommitInfo();
    expect(info.commit).toMatch(/^[0-9a-f]{7}$/);
    expect(info.commitDate).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});
