import { useEffect, useState } from "react";
import type { ToolCallDetail } from "@getpaseo/protocol/agent-types";
import { getHostRuntimeStore } from "@/runtime/host-runtime";

/** Identifies the call behind a `detailPreview` row on its daemon. */
export interface ToolCallFullDetailKey {
  serverId: string;
  agentId: string;
  callId: string;
  turnId?: string;
}

export type ToolCallFullDetailState =
  | { status: "loading" }
  | { status: "ready"; detail: ToolCallDetail; metadata?: Record<string, unknown> }
  /** The daemon no longer has the call (rewound or replaced); keep showing the preview. */
  | { status: "missing" }
  | { status: "error"; message: string };

type SettledState = Exclude<ToolCallFullDetailState, { status: "loading" }>;

// Module scope, not React context: the compact sheet renders in an isolated root without the
// app's providers. Entries are small except MCP App HTML (about 28 KB), so a short bound is enough.
const MAX_CACHED_CALLS = 100;
const settled = new Map<string, SettledState>();
const inFlight = new Map<string, Promise<SettledState>>();
// Bumped when a call settles into the cache, so projections that read it synchronously redo.
// Errors are not cached and do not bump it: a projection that retried on every error would loop.
let version = 0;
const listeners = new Set<() => void>();

function cacheKey(key: ToolCallFullDetailKey): string {
  return JSON.stringify([key.serverId, key.agentId, key.turnId ?? null, key.callId]);
}

function remember(id: string, state: SettledState): void {
  // An error is not cached, so opening the call again retries.
  if (state.status === "error") return;
  settled.delete(id);
  settled.set(id, state);
  if (settled.size > MAX_CACHED_CALLS) {
    const oldest = settled.keys().next().value;
    if (oldest !== undefined) settled.delete(oldest);
  }
  version += 1;
  for (const listener of listeners) listener();
}

/** The whole call if it is already cached; never requests it. */
export function readToolCallFullDetail(key: ToolCallFullDetailKey): SettledState | undefined {
  return settled.get(cacheKey(key));
}

/** Requests the whole call unless it is cached or already on its way. */
export function requestToolCallFullDetail(key: ToolCallFullDetailKey): void {
  if (settled.has(cacheKey(key))) return;
  void load(key);
}

export function subscribeToolCallFullDetails(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getToolCallFullDetailsVersion(): number {
  return version;
}

async function fetchFullDetail(key: ToolCallFullDetailKey): Promise<SettledState> {
  const client = getHostRuntimeStore().getClient(key.serverId);
  if (!client) return { status: "error", message: "Host is not connected" };
  try {
    const payload = await client.fetchToolCallDetail(
      key.agentId,
      key.callId,
      key.turnId ? { turnId: key.turnId } : {},
    );
    if (!payload.detail) return { status: "missing" };
    return {
      status: "ready",
      detail: payload.detail,
      ...(payload.metadata ? { metadata: payload.metadata } : {}),
    };
  } catch (error) {
    return { status: "error", message: error instanceof Error ? error.message : String(error) };
  }
}

function load(key: ToolCallFullDetailKey): Promise<SettledState> {
  const id = cacheKey(key);
  const pending = inFlight.get(id);
  if (pending) return pending;
  const request = fetchFullDetail(key).then((state) => {
    inFlight.delete(id);
    remember(id, state);
    return state;
  });
  inFlight.set(id, request);
  return request;
}

/**
 * The whole tool call behind a page preview, fetched once per call when a view opens it.
 * Pass null while the call is closed or is not a preview; nothing is requested then.
 */
export function useToolCallFullDetail(
  key: ToolCallFullDetailKey | null,
): ToolCallFullDetailState | null {
  const id = key ? cacheKey(key) : null;
  const [state, setState] = useState<ToolCallFullDetailState | null>(() =>
    id ? (settled.get(id) ?? { status: "loading" }) : null,
  );

  useEffect(() => {
    if (!key || !id) {
      setState(null);
      return;
    }
    const cached = settled.get(id);
    if (cached) {
      setState(cached);
      return;
    }
    let active = true;
    setState({ status: "loading" });
    const settle = async () => {
      const next = await load(key);
      if (active) setState(next);
    };
    void settle();
    return () => {
      active = false;
    };
    // `id` encodes every field of `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  return state;
}
