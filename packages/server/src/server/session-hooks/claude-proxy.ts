import type {
  HookCallback,
  HookEvent,
  HookJSONOutput,
  SyncHookJSONOutput,
} from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeOptions } from "../agent/providers/claude/query.js";
import type { AgentSessionHookPort } from "../agent/agent-sdk-types.js";
import { SESSION_HOOK_EVENTS, type SessionHookEvent } from "./events.js";

type ClaudeHooks = NonNullable<ClaudeOptions["hooks"]>;

export function buildClaudeSessionHookProxy(input: {
  sessionHooks: AgentSessionHookPort;
  agentId: string;
  workspaceId: string | null;
  cwd: string;
  sessionId?: string | null;
}): ClaudeHooks {
  const hooks: ClaudeHooks = {};
  for (const event of SESSION_HOOK_EVENTS) {
    hooks[event] = [{ hooks: [createClaudeHookCallback(event, input)] }];
  }
  return hooks;
}

function createClaudeHookCallback(
  event: SessionHookEvent,
  input: {
    sessionHooks: AgentSessionHookPort;
    agentId: string;
    workspaceId: string | null;
    cwd: string;
    sessionId?: string | null;
  },
): HookCallback {
  return async (payload, toolUseId, options): Promise<HookJSONOutput> => {
    const result = await input.sessionHooks.runNative({
      event,
      payload,
      toolUseId,
      signal: options.signal,
      agent: {
        agentId: input.agentId,
        workspaceId: input.workspaceId,
        provider: "claude",
        cwd: input.cwd,
        sessionId: input.sessionId ?? undefined,
      },
    });
    return toClaudeHookOutput(result);
  };
}

export function toClaudeHookOutput(result: {
  continue: boolean;
  decision?: "approve" | "block";
  reason?: string;
  stopReason?: string;
  hookSpecificOutput?: Record<string, unknown>;
}): HookJSONOutput {
  if (
    result.continue &&
    result.decision === undefined &&
    result.reason === undefined &&
    result.hookSpecificOutput === undefined
  ) {
    return {};
  }
  const output: SyncHookJSONOutput = {
    continue: result.continue,
    ...(result.decision ? { decision: result.decision } : {}),
    ...(result.reason
      ? { reason: result.reason, stopReason: result.stopReason ?? result.reason }
      : {}),
  };
  const specific = claudeHookSpecificOutput(result.hookSpecificOutput);
  if (specific) output.hookSpecificOutput = specific;
  return output;
}

function claudeHookSpecificOutput(
  value: Record<string, unknown> | undefined,
): SyncHookJSONOutput["hookSpecificOutput"] | undefined {
  if (!value || typeof value.hookEventName !== "string") return undefined;
  return value as SyncHookJSONOutput["hookSpecificOutput"];
}

export function claudeHookEvents(): HookEvent[] {
  return [...SESSION_HOOK_EVENTS];
}
