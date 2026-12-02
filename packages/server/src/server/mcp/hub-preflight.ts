import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { McpServerConfig } from "@getpaseo/protocol/messages";
import { createTransport } from "./upstream.js";

const PREFLIGHT_TIMEOUT_MS = 10_000;

export interface HubMcpPreflightSuccess {
  ok: true;
  tools: Record<string, readonly string[]>;
}

export interface HubMcpPreflightFailure {
  ok: false;
  server: string;
  detail: string;
}

/**
 * Starts each server on this machine and lists its tools. A failure stops the
 * list. Header and environment values are removed from the error text.
 */
export async function preflightHubMcpServers(
  servers: Record<string, McpServerConfig>,
  cwd: string,
): Promise<HubMcpPreflightSuccess | HubMcpPreflightFailure> {
  const tools: Record<string, string[]> = {};
  for (const [name, config] of Object.entries(servers)) {
    const secrets = secretValues(config);
    try {
      tools[name] = await listToolNames(withWorkingDirectory(config, cwd));
    } catch (error) {
      return {
        ok: false,
        server: name,
        detail: scrubMcpPreflightText(errorText(error), secrets),
      };
    }
  }
  return { ok: true, tools };
}

function withWorkingDirectory(config: McpServerConfig, cwd: string): McpServerConfig {
  if (config.type === "stdio" && config.cwd === undefined && cwd.trim() !== "") {
    return { ...config, cwd };
  }
  return config;
}

async function listToolNames(config: McpServerConfig): Promise<string[]> {
  const client = new Client({ name: "paseo-hub-preflight", version: "0.0.0" });
  const transport = createTransport(config);
  try {
    await withTimeout(client.connect(transport), PREFLIGHT_TIMEOUT_MS);
    const listed = await withTimeout(client.listTools(), PREFLIGHT_TIMEOUT_MS);
    return listed.tools.map((tool) => tool.name);
  } finally {
    await client.close().catch(() => undefined);
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  const guarded = promise.catch((error: unknown) => Promise.reject(error));
  void guarded.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      guarded,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("MCP preflight timed out")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function secretValues(config: McpServerConfig): readonly string[] {
  const values = config.type === "stdio" ? config.env : config.headers;
  return Object.values(values ?? {}).filter((value) => value !== "");
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : "MCP preflight failed";
  return message.slice(0, 300);
}

export function scrubMcpPreflightText(message: string, secrets: readonly string[]): string {
  return secrets.reduce(
    (text, secret) => (secret === "" ? text : text.replaceAll(secret, "[redacted]")),
    message,
  );
}
