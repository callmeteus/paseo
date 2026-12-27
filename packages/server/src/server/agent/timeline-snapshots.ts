import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import type { ProjectedTimelineRow } from "./timeline-projection.js";

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/**
 * A closed agent's projected timeline, kept so the next daemon can open the chat without
 * resuming its provider first. Rebuilding from the provider is the only other source after a
 * restart, and for a long Cursor chat that is a CLI spawn plus a replay of the whole chat.
 *
 * A snapshot exists only while its agent is closed: it is written when the runtime closes and
 * deleted when the agent loads. A daemon that dies with the agent running therefore leaves no
 * snapshot older than the chat; that chat rebuilds from the provider as before.
 */
export interface TimelineSnapshot {
  agentId: string;
  epoch: string;
  nextSeq: number;
  rows: ProjectedTimelineRow[];
}

interface TimelineSnapshotFile extends TimelineSnapshot {
  version: 1;
}

const DIRECTORY = "timeline-snapshots";

function snapshotPath(paseoHome: string, agentId: string): string {
  // Agent ids are UUIDs; anything else is refused rather than allowed to name a path.
  if (!/^[A-Za-z0-9-]+$/.test(agentId)) throw new Error(`Invalid agent id: ${agentId}`);
  return path.join(paseoHome, DIRECTORY, `${agentId}.json.gz`);
}

/** Writes atomically: a crash mid-write leaves the previous file or none. */
export async function writeTimelineSnapshot(
  paseoHome: string,
  snapshot: TimelineSnapshot,
): Promise<void> {
  const target = snapshotPath(paseoHome, snapshot.agentId);
  await mkdir(path.dirname(target), { recursive: true });
  const file: TimelineSnapshotFile = { version: 1, ...snapshot };
  const temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, await gzipAsync(JSON.stringify(file)));
  await rename(temporary, target);
}

function isSnapshotFile(value: unknown, agentId: string): value is TimelineSnapshotFile {
  if (!value || typeof value !== "object") return false;
  const file = value as Partial<TimelineSnapshotFile>;
  return (
    file.version === 1 &&
    file.agentId === agentId &&
    typeof file.epoch === "string" &&
    typeof file.nextSeq === "number" &&
    Array.isArray(file.rows)
  );
}

/** Reads and deletes the agent's snapshot. Null when there is none or it cannot be read. */
export async function takeTimelineSnapshot(
  paseoHome: string,
  agentId: string,
): Promise<TimelineSnapshot | null> {
  const target = snapshotPath(paseoHome, agentId);
  let raw: Buffer;
  try {
    raw = await readFile(target);
  } catch {
    return null;
  }
  await rm(target, { force: true });
  try {
    const parsed: unknown = JSON.parse((await gunzipAsync(raw)).toString("utf8"));
    if (!isSnapshotFile(parsed, agentId)) return null;
    const { version: _version, ...snapshot } = parsed;
    return snapshot;
  } catch {
    return null;
  }
}

export async function discardTimelineSnapshot(paseoHome: string, agentId: string): Promise<void> {
  await rm(snapshotPath(paseoHome, agentId), { force: true });
}
