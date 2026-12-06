/**
 * Provider-specific application of a Hub `deniedTools` list.
 *
 * The list is a protocol field. It is never written into `providerOptions`,
 * because a provider that does not know a key rejects the whole agent.
 */

const OPENCODE_BUILTINS = new Set([
  "read",
  "edit",
  "glob",
  "grep",
  "list",
  "bash",
  "task",
  "shell",
  "subagent",
  "external_directory",
  "todowrite",
  "question",
  "webfetch",
  "websearch",
  "codesearch",
  "repo_clone",
  "repo_overview",
  "lsp",
  "doom_loop",
  "skill",
]);

export class DeniedToolsUnsupportedError extends Error {
  constructor(readonly provider: string) {
    super(`Provider '${provider}' cannot deny tools`);
    this.name = "DeniedToolsUnsupportedError";
  }
}

/**
 * Refuses to create an agent when the provider has no way to withhold tools.
 *
 * An empty list is a no-op, so a trigger that does not deny tools still runs.
 */
export function assertDeniedToolsSupported(
  provider: string,
  supported: boolean,
  deniedTools: readonly string[] | undefined,
): void {
  if (deniedTools === undefined || deniedTools.length === 0 || supported) return;
  throw new DeniedToolsUnsupportedError(provider);
}

export function sanitizeOpenCodeToken(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

/** OpenCode v2 names `bash` and `task` by the permission action the session stores. */
export function openCodeNativeAction(action: string): string {
  if (action === "bash") return "shell";
  if (action === "task") return "subagent";
  return action;
}

export interface OpenCodeDenyRule {
  permission: string;
  pattern: "*";
  action: "deny";
}

/**
 * Permission rules that withhold each denied tool.
 *
 * A builtin is denied under its own name (v2 also renames `bash` and `task`).
 * Any other name is denied as written and, for each MCP server, as
 * `{server}_{name}` unless the written name already has that server's prefix.
 * That prefix is the name an OpenCode session shows for an MCP tool.
 */
export function openCodeDeniedPermissions(input: {
  deniedTools: readonly string[];
  mcpServers: readonly string[];
  sanitize: boolean;
}): OpenCodeDenyRule[] {
  const seen = new Set<string>();
  const rules: OpenCodeDenyRule[] = [];
  const servers = input.mcpServers.map((server) =>
    input.sanitize ? sanitizeOpenCodeToken(server) : server,
  );
  const add = (permission: string) => {
    if (permission.length === 0 || seen.has(permission)) return;
    seen.add(permission);
    rules.push({ permission, pattern: "*", action: "deny" });
  };
  for (const raw of input.deniedTools) {
    const name = input.sanitize ? sanitizeOpenCodeToken(raw) : raw;
    const action = input.sanitize ? openCodeNativeAction(name) : name;
    add(action);
    if (OPENCODE_BUILTINS.has(name) || OPENCODE_BUILTINS.has(action)) continue;
    for (const server of servers) {
      const prefix = `${server}_`;
      if (name.startsWith(prefix) || action.startsWith(prefix)) continue;
      add(`${prefix}${action}`);
    }
  }
  return rules;
}

/**
 * Claude withholds tools through `disallowedTools`. Names are passed through:
 * the author writes the name the session shows, including `mcp__server__tool`.
 */
export function claudeDisallowedTools(
  existing: readonly string[] | undefined,
  extra: readonly (readonly string[] | undefined)[],
): string[] | undefined {
  const merged: string[] = [];
  for (const name of [...(existing ?? []), ...extra.flatMap((list) => list ?? [])]) {
    if (!merged.includes(name)) merged.push(name);
  }
  return merged.length === 0 ? undefined : merged;
}
