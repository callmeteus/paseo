import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { PASEO_CONFIG_FILE_NAME } from "../../utils/paseo-config-file.js";
import { isSessionHookEvent, SESSION_HOOK_EVENTS, type SessionHookEvent } from "./events.js";

export const SESSION_HOOKS_FILE_NAME = "hooks.json";
export const DEFAULT_HOOK_TIMEOUT_SECONDS = 30;

export interface SessionHookCommand {
  command: string;
  timeoutMs: number;
}

export interface SessionHookMatcherGroup {
  matcher: string | null;
  commands: SessionHookCommand[];
}

export type SessionHookGroups = Record<SessionHookEvent, SessionHookMatcherGroup[]>;

interface CachedHooksFile {
  mtimeMs: number;
  size: number;
  groups: SessionHookGroups;
}

const fileCache = new Map<string, CachedHooksFile>();

export function emptySessionHookGroups(): SessionHookGroups {
  return {
    SessionStart: [],
    SessionEnd: [],
    UserPromptSubmit: [],
    PreToolUse: [],
    PostToolUse: [],
    PostToolUseFailure: [],
    PermissionRequest: [],
    Stop: [],
    StopFailure: [],
    Notification: [],
    SubagentStart: [],
    SubagentStop: [],
  };
}

export function resolveDaemonHooksPath(paseoHome: string): string {
  return join(paseoHome, SESSION_HOOKS_FILE_NAME);
}

export function resolveProjectHooksPath(cwd: string): string {
  return join(cwd, PASEO_CONFIG_FILE_NAME);
}

export async function loadSessionHookGroups(input: {
  paseoHome: string;
  cwd: string;
}): Promise<SessionHookGroups> {
  const daemon = await readCachedGroups(resolveDaemonHooksPath(input.paseoHome), "hooks.json");
  const project = await readCachedGroups(resolveProjectHooksPath(input.cwd), "paseo.json");
  return mergeSessionHookGroups(daemon, project);
}

export function mergeSessionHookGroups(...sources: SessionHookGroups[]): SessionHookGroups {
  const merged = emptySessionHookGroups();
  for (const source of sources) {
    for (const event of SESSION_HOOK_EVENTS) {
      merged[event] = [...merged[event], ...source[event]];
    }
  }
  return merged;
}

export function selectHookCommands(input: {
  groups: SessionHookGroups;
  event: SessionHookEvent;
  matchValue?: string;
}): SessionHookCommand[] {
  const commands: SessionHookCommand[] = [];
  for (const group of input.groups[input.event]) {
    if (!matcherAccepts(group.matcher, input.matchValue)) continue;
    commands.push(...group.commands);
  }
  return commands;
}

function matcherAccepts(matcher: string | null, value: string | undefined): boolean {
  if (matcher === null || matcher === "") return true;
  if (value === undefined) return true;
  try {
    return new RegExp(matcher).test(value);
  } catch {
    return false;
  }
}

async function readCachedGroups(
  filePath: string,
  kind: "hooks.json" | "paseo.json",
): Promise<SessionHookGroups> {
  let stats: { mtimeMs: number; size: number };
  try {
    stats = await stat(filePath);
  } catch {
    fileCache.delete(filePath);
    return emptySessionHookGroups();
  }
  const cached = fileCache.get(filePath);
  if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
    return cached.groups;
  }
  try {
    const parsed: unknown = JSON.parse(await readFile(filePath, "utf8"));
    const groups = groupsFromFile(parsed, kind);
    fileCache.set(filePath, { mtimeMs: stats.mtimeMs, size: stats.size, groups });
    return groups;
  } catch {
    fileCache.delete(filePath);
    return emptySessionHookGroups();
  }
}

function groupsFromFile(parsed: unknown, kind: "hooks.json" | "paseo.json"): SessionHookGroups {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return emptySessionHookGroups();
  }
  const record = parsed as { hooks?: unknown };
  if (kind === "paseo.json") {
    return parseHookGroups(record.hooks);
  }
  if (record.hooks !== undefined) {
    return parseHookGroups(record.hooks);
  }
  return parseHookGroups(parsed);
}

export function parseHookGroups(value: unknown): SessionHookGroups {
  const groups = emptySessionHookGroups();
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return groups;
  }
  for (const [event, matchers] of Object.entries(value as Record<string, unknown>)) {
    if (!isSessionHookEvent(event) || !Array.isArray(matchers)) continue;
    groups[event] = matchers.flatMap(parseMatcherGroup);
  }
  return groups;
}

function parseMatcherGroup(value: unknown): SessionHookMatcherGroup[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const record = value as { matcher?: unknown; hooks?: unknown };
  const commands = Array.isArray(record.hooks) ? record.hooks.flatMap(parseCommand) : [];
  if (commands.length === 0) return [];
  return [
    {
      matcher: typeof record.matcher === "string" ? record.matcher : null,
      commands,
    },
  ];
}

function parseCommand(value: unknown): SessionHookCommand[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const record = value as { type?: unknown; command?: unknown; timeout?: unknown };
  if (record.type !== undefined && record.type !== "command") return [];
  if (typeof record.command !== "string" || record.command.trim().length === 0) return [];
  return [
    {
      command: record.command,
      timeoutMs: timeoutMs(record.timeout),
    },
  ];
}

function timeoutMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_HOOK_TIMEOUT_SECONDS * 1000;
  }
  return Math.round(value * 1000);
}
