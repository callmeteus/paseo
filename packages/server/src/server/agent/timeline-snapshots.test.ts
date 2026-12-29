import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import {
  discardTimelineSnapshot,
  takeTimelineSnapshot,
  writeTimelineSnapshot,
  type TimelineSnapshot,
} from "./timeline-snapshots.js";

let home: string;
beforeEach(async () => {
  home = await createTempDir("timeline-snapshots-", { cleanup: "manual" });
});
afterEach(async () => {
  await removeTempDir(home);
});

const snapshot: TimelineSnapshot = {
  agentId: "6393f3ab-d839-4f38-a3da-26d04c323298",
  epoch: "epoch-1",
  nextSeq: 3,
  rows: [
    {
      seq: 1,
      seqStart: 1,
      seqEnd: 1,
      timestamp: "2026-12-26T00:00:00.000Z",
      item: { type: "user_message", text: "oi" },
      sourceSeqRanges: [{ startSeq: 1, endSeq: 1 }],
      collapsed: [],
    },
  ],
};

test("a snapshot is read once: taking it deletes the file", async () => {
  await writeTimelineSnapshot(home, snapshot);
  expect(await takeTimelineSnapshot(home, snapshot.agentId)).toEqual(snapshot);
  expect(await takeTimelineSnapshot(home, snapshot.agentId)).toBeNull();
  expect(await readdir(path.join(home, "timeline-snapshots"))).toEqual([]);
});

test("an unreadable snapshot is dropped instead of restored", async () => {
  await mkdir(path.join(home, "timeline-snapshots"), { recursive: true });
  const file = path.join(home, "timeline-snapshots", `${snapshot.agentId}.json.gz`);
  await writeFile(file, "not gzip");
  expect(await takeTimelineSnapshot(home, snapshot.agentId)).toBeNull();
  expect(await readdir(path.join(home, "timeline-snapshots"))).toEqual([]);
});

test("discarding removes a snapshot and tolerates none", async () => {
  await writeTimelineSnapshot(home, snapshot);
  await discardTimelineSnapshot(home, snapshot.agentId);
  await discardTimelineSnapshot(home, snapshot.agentId);
  expect(await takeTimelineSnapshot(home, snapshot.agentId)).toBeNull();
});

test("an agent id cannot name a path outside the snapshot directory", async () => {
  await expect(writeTimelineSnapshot(home, { ...snapshot, agentId: "../escape" })).rejects.toThrow(
    "Invalid agent id",
  );
});
