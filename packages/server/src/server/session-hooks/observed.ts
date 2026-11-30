import type { AgentStreamEvent, ToolCallTimelineItem } from "../agent/agent-sdk-types.js";
import type { SessionHookEvent } from "./events.js";

export interface ObservedSessionHook {
  event: SessionHookEvent;
  matchValue?: string;
  extra: Record<string, unknown>;
}

export function observedHookFromStreamEvent(event: AgentStreamEvent): ObservedSessionHook | null {
  if (event.type === "permission_requested") {
    return {
      event: "PermissionRequest",
      extra: {
        tool_name: event.request.name,
        tool_use_id: event.request.id,
      },
    };
  }
  if (event.type === "turn_completed") {
    return { event: "Stop", extra: { outcome: "completed" } };
  }
  if (event.type === "turn_canceled") {
    return { event: "Stop", extra: { outcome: "canceled", reason: event.reason } };
  }
  if (event.type === "turn_failed") {
    return {
      event: "StopFailure",
      extra: { error: event.error, code: event.code },
    };
  }
  if (event.type !== "timeline" || event.item.type !== "tool_call") {
    return null;
  }
  return observedHookFromToolCall(event.item);
}

export function observedHookFromToolCall(item: ToolCallTimelineItem): ObservedSessionHook | null {
  if (item.status === "running") {
    return {
      event: "PreToolUse",
      matchValue: item.name,
      extra: {
        tool_name: item.name,
        tool_use_id: item.callId,
        tool_input: toolCallInput(item),
      },
    };
  }
  if (item.status === "completed") {
    return {
      event: "PostToolUse",
      matchValue: item.name,
      extra: {
        tool_name: item.name,
        tool_use_id: item.callId,
        tool_input: toolCallInput(item),
        tool_response: toolCallOutput(item),
      },
    };
  }
  if (item.status === "failed") {
    return {
      event: "PostToolUseFailure",
      matchValue: item.name,
      extra: {
        tool_name: item.name,
        tool_use_id: item.callId,
        tool_input: toolCallInput(item),
        error: item.error,
      },
    };
  }
  return null;
}

function toolCallInput(item: ToolCallTimelineItem): unknown {
  return item.detail;
}

function toolCallOutput(item: ToolCallTimelineItem): unknown {
  if (item.detail.type === "shell") return item.detail.output;
  if (item.detail.type === "unknown") return item.detail.output;
  return undefined;
}
