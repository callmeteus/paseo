import type { Logger } from "pino";
import type {
  AgentSessionHookNativeInput,
  AgentSessionHookNativeResult,
} from "../agent/agent-sdk-types.js";
import {
  loadSessionHookGroups,
  selectHookCommands,
  type SessionHookCommand,
  type SessionHookGroups,
} from "./config.js";
import { isSessionHookEvent, type SessionHookDelivery, type SessionHookEvent } from "./events.js";
import { buildSessionHookPayload, type SessionHookAgentContext } from "./payload.js";
import { runHookCommands, type SessionHookExecutor, type SessionHookRunResult } from "./runner.js";

export interface SessionHookService {
  runNative(input: AgentSessionHookNativeInput): Promise<AgentSessionHookNativeResult>;
  runObserved(input: {
    event: SessionHookEvent;
    agent: SessionHookAgentContext;
    matchValue?: string;
    extra?: Record<string, unknown>;
  }): Promise<SessionHookRunResult>;
}

export function createSessionHookService(options: {
  paseoHome: string;
  logger: Logger;
  executor?: SessionHookExecutor;
  loadGroups?: (input: {
    paseoHome: string;
    cwd: string;
  }) => SessionHookGroups | Promise<SessionHookGroups>;
}): SessionHookService {
  const loadGroups = options.loadGroups ?? loadSessionHookGroups;
  const logger = options.logger.child({ module: "session-hooks" });

  async function run(input: {
    event: SessionHookEvent;
    delivery: SessionHookDelivery;
    agent: SessionHookAgentContext;
    matchValue?: string;
    extra?: Record<string, unknown>;
    payload?: unknown;
    signal?: AbortSignal;
  }): Promise<SessionHookRunResult> {
    const commands = await resolveCommands(input);
    if (commands.length === 0) {
      return { blocked: false, continue: true };
    }
    const stdin = JSON.stringify(
      input.payload ??
        buildSessionHookPayload({
          event: input.event,
          delivery: input.delivery,
          agent: input.agent,
          extra: input.extra,
        }),
    );
    try {
      return await runHookCommands({
        commands,
        event: input.event,
        delivery: input.delivery,
        agent: input.agent,
        stdin,
        executor: options.executor,
        signal: input.signal,
      });
    } catch (error) {
      logger.warn({ err: error, event: input.event }, "Session hook command failed");
      return { blocked: false, continue: true };
    }
  }

  async function resolveCommands(input: {
    event: SessionHookEvent;
    agent: SessionHookAgentContext;
    matchValue?: string;
  }): Promise<SessionHookCommand[]> {
    const groups = await loadGroups({ paseoHome: options.paseoHome, cwd: input.agent.cwd });
    return selectHookCommands({
      groups,
      event: input.event,
      matchValue: input.matchValue,
    });
  }

  return {
    async runNative(input) {
      if (!isSessionHookEvent(input.event)) {
        return { continue: true };
      }
      const result = await run({
        event: input.event,
        delivery: "native",
        agent: input.agent,
        matchValue: nativeMatchValue(input.payload),
        payload: withPaseoContext(input.payload, input.agent, "native", input.event),
        signal: input.signal,
      });
      return toNativeResult(result);
    },
    async runObserved(input) {
      return run({
        event: input.event,
        delivery: "observed",
        agent: input.agent,
        matchValue: input.matchValue,
        extra: input.extra,
      });
    },
  };
}

function nativeMatchValue(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const toolName = (payload as { tool_name?: unknown }).tool_name;
  return typeof toolName === "string" ? toolName : undefined;
}

function withPaseoContext(
  payload: unknown,
  agent: SessionHookAgentContext,
  delivery: SessionHookDelivery,
  event: SessionHookEvent,
): Record<string, unknown> {
  const record =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {};
  return {
    ...record,
    hook_event_name: typeof record.hook_event_name === "string" ? record.hook_event_name : event,
    cwd: typeof record.cwd === "string" ? record.cwd : agent.cwd,
    session_id:
      typeof record.session_id === "string"
        ? record.session_id
        : (agent.sessionId ?? agent.agentId),
    paseo: {
      agent_id: agent.agentId,
      workspace_id: agent.workspaceId,
      provider: agent.provider,
      delivery,
    },
  };
}

function toNativeResult(result: SessionHookRunResult): AgentSessionHookNativeResult {
  return {
    continue: result.continue,
    ...(result.decision ? { decision: result.decision } : {}),
    ...(result.reason ? { reason: result.reason, stopReason: result.reason } : {}),
    ...(result.hookSpecificOutput ? { hookSpecificOutput: result.hookSpecificOutput } : {}),
  };
}
