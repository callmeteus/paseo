import { createHash } from "node:crypto";

/**
 * MCP App HTML by content hash, daemon-wide. One app's HTML (about 28 KB for the
 * luckymaker-prod tools) rides on every call of its tool; live events send capable clients the
 * hash instead, and the client fetches the HTML once per hash.
 *
 * Bounded by entry count: a daemon sees few distinct apps. A hash that fell out, or one from
 * before a restart, is recovered from the agent's timeline (AgentManager.findMcpAppHtml).
 */
const MAX_ENTRIES = 200;
const htmlByHash = new Map<string, string>();

export function hashMcpAppHtml(html: string): string {
  return createHash("sha256").update(html).digest("hex");
}

/** Stores the HTML and returns its reference. */
export function rememberMcpAppHtml(html: string): string {
  const hash = hashMcpAppHtml(html);
  htmlByHash.delete(hash);
  htmlByHash.set(hash, html);
  if (htmlByHash.size > MAX_ENTRIES) {
    const oldest = htmlByHash.keys().next().value;
    if (oldest !== undefined) htmlByHash.delete(oldest);
  }
  return hash;
}

export function lookupMcpAppHtml(hash: string): string | undefined {
  return htmlByHash.get(hash);
}
