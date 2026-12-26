// eslint-disable-next-line paseo/no-sync-io -- merge: pre-existing synchronous IO
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { McpServerConfig } from "@getpaseo/protocol/messages";

/**
 * The harness owns the MCP connection, but Paseo needs the server config to
 * read an MCP App's `ui://` resource for display. Cursor keeps its servers in
 * the project's `.cursor/mcp.json`; read that file without modifying it.
 */
export function readProjectMcpConfigs(cwd: string): Record<string, McpServerConfig> {
  return readMcpConfigFile(path.join(cwd, ".cursor", "mcp.json"), cwd);
}

/**
 * Cursor keeps user-level servers in `~/.cursor/mcp.json` and project servers
 * in `<cwd>/.cursor/mcp.json`. The project file wins on a shared name.
 * Tests pass `userConfigFile` so this does not read the real home directory.
 */
export function findCursorMcpServer(
  cwd: string,
  name: string,
  userConfigFile = path.join(homedir(), ".cursor", "mcp.json"),
): McpServerConfig | null {
  const project = readProjectMcpConfigs(cwd)[name];
  if (project) return project;
  return readMcpConfigFile(userConfigFile, cwd)[name] ?? null;
}

/**
 * User-level Cursor servers Paseo can run behind its elicitation shim.
 *
 * Cursor's own MCP client answers `elicitation/create` with `decline` and
 * never draws a card, so a confirmation-gated tool comes back cancelled before
 * the user sees anything. ACP `session/new` servers replace native ones of the
 * same name, so handing these to Cursor through the shim puts Paseo's card in
 * front of the call. Only stdio servers qualify: HTTP servers may hold Cursor's
 * OAuth tokens, which the shim does not have. Servers using Cursor-only
 * interpolation (`envFile`, `${env:...}`) and servers disabled for this project
 * stay with Cursor.
 */
export function readCursorUserMcpServers(
  cwd: string,
  options: { userConfigFile?: string; projectDataDir?: string } = {},
): Record<string, McpServerConfig> {
  const userConfigFile = options.userConfigFile ?? path.join(homedir(), ".cursor", "mcp.json");
  const servers = readMcpConfigFile(userConfigFile, cwd);
  const disabled = readDisabledServers(options.projectDataDir ?? cursorProjectDataDir(cwd));
  const result: Record<string, McpServerConfig> = {};
  for (const [name, config] of Object.entries(servers)) {
    if (config.type !== "stdio" || disabled.has(name)) continue;
    if ("envFile" in config || JSON.stringify(config).includes("${")) continue;
    result[name] = config;
  }
  return result;
}

/** Mirrors cursor-agent's per-project data directory (`~/.cursor/projects/<slug>`). */
function cursorProjectDataDir(cwd: string): string {
  const dataDir = process.env.CURSOR_DATA_DIR?.trim() || path.join(homedir(), ".cursor");
  const slug = gitRoot(cwd)
    .replace(/[^a-zA-Z0-9]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return path.join(dataDir, "projects", slug);
}

function gitRoot(cwd: string): string {
  const start = path.resolve(cwd);
  let current = start;
  for (;;) {
    if (existsSync(path.join(current, ".git"))) return current;
    const parent = path.dirname(current);
    if (parent === current) return start;
    current = parent;
  }
}

function readDisabledServers(projectDataDir: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(path.join(projectDataDir, "mcp-disabled.json"), "utf8"),
    );
    return new Set(Array.isArray(parsed) ? parsed.filter((name) => typeof name === "string") : []);
  } catch {
    return new Set();
  }
}

function readMcpConfigFile(file: string, cwd: string): Record<string, McpServerConfig> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null) return {};
  const container = parsed as Record<string, unknown>;
  const servers = container.mcpServers ?? container.servers;
  if (typeof servers !== "object" || servers === null || Array.isArray(servers)) return {};

  const result: Record<string, McpServerConfig> = {};
  for (const [name, raw] of Object.entries(servers)) {
    const config = withStdioType(substituteWorkspaceFolder(raw, cwd));
    if (isMcpServerConfig(config)) result[name] = config;
  }
  return result;
}

function substituteWorkspaceFolder(value: unknown, cwd: string): unknown {
  if (typeof value === "string") return value.replaceAll("${workspaceFolder}", cwd);
  if (Array.isArray(value)) return value.map((item) => substituteWorkspaceFolder(item, cwd));
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).map(([key, item]) => [
      key,
      key === "envFile" && typeof item === "string"
        ? item.replaceAll("${workspaceFolder}", cwd)
        : substituteWorkspaceFolder(item, cwd),
    ]);
    return Object.fromEntries(entries);
  }
  return value;
}

/** Cursor treats a `command` entry without `type` as stdio. */
function withStdioType(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const config = value as Record<string, unknown>;
  if (config.type === undefined && typeof config.command === "string") {
    return { type: "stdio", ...config };
  }
  return value;
}

function isMcpServerConfig(value: unknown): value is McpServerConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const config = value as Record<string, unknown>;
  return (
    (config.type === "stdio" && typeof config.command === "string") ||
    (typeof config.url === "string" &&
      (config.type === "http" || config.type === "sse" || config.type === undefined))
  );
}
