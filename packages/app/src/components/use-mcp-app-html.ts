import { useEffect, useState } from "react";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { readMcpAppHtml } from "./mcp-app-detail";

// One entry per distinct app per host; a session sees a handful. Missing HTML is cached as null
// so a call whose app is gone does not ask again on every render.
const MAX_CACHED_APPS = 50;
const settled = new Map<string, string | null>();
const inFlight = new Map<string, Promise<string | null>>();

function readMcpAppHtmlRef(metadata: Record<string, unknown> | undefined): string | null {
  const ref = metadata?.mcpAppHtmlRef;
  return typeof ref === "string" && ref.length > 0 ? ref : null;
}

function remember(id: string, html: string | null): void {
  settled.delete(id);
  settled.set(id, html);
  if (settled.size > MAX_CACHED_APPS) {
    const oldest = settled.keys().next().value;
    if (oldest !== undefined) settled.delete(oldest);
  }
}

async function fetchHtml(serverId: string, agentId: string, hash: string): Promise<string | null> {
  const client = getHostRuntimeStore().getClient(serverId);
  if (!client) throw new Error("Host is not connected");
  const payload = await client.fetchMcpAppHtml(agentId, hash);
  return payload.html;
}

function load(serverId: string, agentId: string, hash: string): Promise<string | null> {
  const id = `${serverId}\n${hash}`;
  const pending = inFlight.get(id);
  if (pending) return pending;
  const request = fetchHtml(serverId, agentId, hash).then(
    (html) => {
      inFlight.delete(id);
      remember(id, html);
      return html;
    },
    () => {
      // Not cached: the next render that needs it asks again.
      inFlight.delete(id);
      return null;
    },
  );
  inFlight.set(id, request);
  return request;
}

/**
 * The MCP App HTML of a tool call. Live events carry `mcpAppHtmlRef` instead of the HTML, which
 * repeats on every call of the tool; the HTML is fetched once per app and shared by every call.
 * Null until it is known, or when the call has no app.
 */
export function useMcpAppHtml(input: {
  serverId: string | undefined;
  agentId: string | undefined;
  metadata: Record<string, unknown> | undefined;
}): string | null {
  const inline = readMcpAppHtml(input.metadata);
  const ref = inline ? null : readMcpAppHtmlRef(input.metadata);
  const id = ref && input.serverId ? `${input.serverId}\n${ref}` : null;
  const [fetched, setFetched] = useState<string | null>(() =>
    id ? (settled.get(id) ?? null) : null,
  );

  useEffect(() => {
    if (!id || !ref || !input.serverId || !input.agentId) {
      setFetched(null);
      return;
    }
    if (settled.has(id)) {
      setFetched(settled.get(id) ?? null);
      return;
    }
    let active = true;
    const settle = async () => {
      const html = await load(input.serverId as string, input.agentId as string, ref);
      if (active) setFetched(html);
    };
    void settle();
    return () => {
      active = false;
    };
  }, [id, ref, input.serverId, input.agentId]);

  if (inline) return inline;
  // The fetched value passes the same check as inline HTML.
  return fetched ? readMcpAppHtml({ mcpAppHtml: fetched }) : null;
}
