import type { ToolCallDetail } from "@getpaseo/protocol/agent-types";
import { mcpAppHasRenderableResult } from "./mcp-app-protocol";

/** Statuses a tool call view renders, including the orchestrator's "executing". */
export type ToolCallViewStatus = "executing" | "running" | "completed" | "failed" | "canceled";

export function readUnknownDetail(detail: ToolCallDetail | undefined): {
  input: unknown;
  result: unknown;
} {
  return detail?.type === "unknown"
    ? { input: detail.input, result: detail.output }
    : { input: null, result: null };
}

export function readMcpToolName(
  metadata: Record<string, unknown> | undefined,
  fallback: string,
): string {
  return typeof metadata?.mcpToolName === "string" ? metadata.mcpToolName : fallback;
}

export function readMcpAppHtml(metadata: Record<string, unknown> | undefined): string | null {
  const value = metadata?.mcpAppHtml;
  return typeof value === "string" && /<html[\s>]/i.test(value) ? value : null;
}

export function readMcpAppResult(metadata: Record<string, unknown> | undefined): unknown {
  return metadata?.mcpAppResult;
}

export function shouldRenderMcpApp(
  html: string | null,
  status: ToolCallViewStatus,
  result: unknown,
): boolean {
  if (!html) return false;
  if (status === "running" || status === "executing") return true;
  return mcpAppHasRenderableResult(result);
}
