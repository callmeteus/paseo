/* eslint-disable paseo/no-sync-io -- commit-stamp is read once from getPaseoCommitInfo */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

const CommitStampSchema = z.object({
  commit: z.string().trim().min(7),
  commitDate: z.string().trim().min(1),
});

export interface CommitStamp {
  commit: string;
  commitDate: string;
}

export const COMMIT_STAMP_FILENAME = "commit-stamp.json";

export function parseCommitStamp(value: unknown): CommitStamp | null {
  const parsed = CommitStampSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function readCommitStampFile(filePath: string): CommitStamp | null {
  if (!existsSync(filePath)) return null;
  try {
    return parseCommitStamp(JSON.parse(readFileSync(filePath, "utf8")));
  } catch {
    return null;
  }
}

export function commitStampCandidates(input: {
  resourcesPath?: string | undefined;
  paseoHome?: string | undefined;
}): string[] {
  const paths: string[] = [];
  if (input.resourcesPath) {
    paths.push(path.join(input.resourcesPath, COMMIT_STAMP_FILENAME));
  }
  if (input.paseoHome) {
    paths.push(path.join(input.paseoHome, COMMIT_STAMP_FILENAME));
  }
  return paths;
}

export function readAvailableCommitStamp(input: {
  resourcesPath?: string | undefined;
  paseoHome?: string | undefined;
}): CommitStamp | null {
  for (const filePath of commitStampCandidates(input)) {
    const stamp = readCommitStampFile(filePath);
    if (stamp) return stamp;
  }
  return null;
}

export function resolveCommitStampPath(input: {
  resourcesPath?: string | undefined;
  paseoHome?: string | undefined;
}): string | null {
  return commitStampCandidates(input)[0] ?? null;
}
