import type { SessionHookDelivery, SessionHookEvent } from "./events.js";

export interface SessionHookAgentContext {
  agentId: string;
  workspaceId: string | null;
  provider: string;
  cwd: string;
  sessionId?: string;
}

export interface SessionHookPayload extends Record<string, unknown> {
  hook_event_name: SessionHookEvent;
  cwd: string;
  session_id: string;
  paseo: {
    agent_id: string;
    workspace_id: string | null;
    provider: string;
    delivery: SessionHookDelivery;
  };
}

export function buildSessionHookPayload(input: {
  event: SessionHookEvent;
  delivery: SessionHookDelivery;
  agent: SessionHookAgentContext;
  extra?: Record<string, unknown>;
}): SessionHookPayload {
  return {
    ...input.extra,
    hook_event_name: input.event,
    cwd: input.agent.cwd,
    session_id: input.agent.sessionId ?? input.agent.agentId,
    paseo: {
      agent_id: input.agent.agentId,
      workspace_id: input.agent.workspaceId,
      provider: input.agent.provider,
      delivery: input.delivery,
    },
  };
}

export function sessionHookEnv(input: {
  event: SessionHookEvent;
  delivery: SessionHookDelivery;
  agent: SessionHookAgentContext;
}): Record<string, string> {
  return {
    PASEO_HOOK_EVENT: input.event,
    PASEO_HOOK_DELIVERY: input.delivery,
    PASEO_HOOK_PROVIDER: input.agent.provider,
    PASEO_AGENT_ID: input.agent.agentId,
    PASEO_AGENT_CWD: input.agent.cwd,
    ...(input.agent.workspaceId ? { PASEO_WORKSPACE_ID: input.agent.workspaceId } : {}),
  };
}

export function promptTextFromBlocks(
  prompt: string | ReadonlyArray<{ type: string; text?: string }>,
  submittedPromptText?: string,
): string {
  if (submittedPromptText !== undefined && submittedPromptText.length > 0) {
    return submittedPromptText;
  }
  if (typeof prompt === "string") return prompt;
  return prompt
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text ?? "")
    .join("\n");
}
