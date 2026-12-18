/**
 * MCP elicitation for agents that a Hub execution owns.
 *
 * An ordinary Paseo session renders the request as a question card. A Hub
 * execution has no person watching the daemon, so the request travels to the
 * Hub, which shows a card in the conversation that started the run and answers
 * with an accept or a decline. The answer keeps the MCP call alive: the
 * provider awaits it exactly like a local card.
 *
 * Registration happens when the session that created the agent is a Hub
 * session: `hub.execute` without local owner authority such as
 * `workspace.write`. Providers ask through {@link hubElicitationRouter}; an
 * agent with no registration keeps the local card.
 */

/** How long the daemon waits for the Hub before declining on its own. */
export const HUB_ELICITATION_TIMEOUT_MS = 20 * 60_000;

/** One elicitation as the MCP server asked for it. */
export interface HubElicitationPrompt {
  server: string;
  /** Tool the server was running, when the daemon saw the call start. */
  tool: string | null;
  message: string;
  /** JSON schema the server wants filled. An empty property list is a yes/no. */
  requestedSchema: unknown;
  /** How long the Hub has to answer, echoed to the Hub so it can expire first. */
  timeoutMs: number;
}

export type HubElicitationAnswer =
  | { action: "accept"; content: Record<string, unknown> }
  | { action: "decline" }
  | { action: "cancel" };

/** The Hub side of one agent: sends the prompt and resolves with the answer. */
export interface HubElicitationTransport {
  ask(prompt: HubElicitationPrompt): Promise<HubElicitationAnswer>;
  /** The session no longer exists; pending prompts are declined. */
  cancel(reason: string): void;
}

interface Registration {
  sessionId: string;
  transport: HubElicitationTransport;
}

class HubElicitationRegistry {
  private readonly byAgent = new Map<string, Registration>();
  private readonly lastTool = new Map<string, string>();

  /**
   * Ties an agent to the Hub session that created it.
   *
   * @param agentId - Agent the session created
   * @param sessionId - Session key, so closing one socket clears its agents
   * @param transport - Sends the prompt to that session's Hub
   */
  register(agentId: string, sessionId: string, transport: HubElicitationTransport): void {
    this.byAgent.set(agentId, { sessionId, transport });
  }

  unregisterAgent(agentId: string): void {
    const registration = this.byAgent.get(agentId);
    if (registration) {
      this.byAgent.delete(agentId);
      registration.transport.cancel("the Hub session ended");
    }
    this.lastTool.delete(agentId);
  }

  unregisterSession(sessionId: string): void {
    for (const [agentId, registration] of this.byAgent) {
      if (registration.sessionId !== sessionId) continue;
      this.byAgent.delete(agentId);
      registration.transport.cancel("the Hub session ended");
      this.lastTool.delete(agentId);
    }
  }

  /** Records the tool a provider started, so an elicitation can name it. */
  noteToolCall(agentId: string, name: string): void {
    if (this.byAgent.has(agentId)) this.lastTool.set(agentId, name);
  }

  /**
   * Stops waiting for this agent's open confirmation.
   *
   * A tool call the client dropped leaves a card whose button cannot do
   * anything; the transport tells the Hub to close it instead of leaving a
   * person clicking a request that no longer exists.
   *
   * @param agentId - Agent the confirmation belongs to
   * @param reason - Why the daemon stopped waiting
   * @returns Nothing.
   */
  cancelAgent(agentId: string, reason: string): void {
    this.byAgent.get(agentId)?.transport.cancel(reason);
  }

  has(agentId: string): boolean {
    return this.byAgent.has(agentId);
  }

  /**
   * Sends one elicitation to the Hub for this agent.
   *
   * @returns The answer, or null when the agent keeps the local card
   */
  ask(agentId: string | undefined, input: Omit<HubElicitationPrompt, "tool" | "timeoutMs">) {
    if (!agentId) return null;
    const registration = this.byAgent.get(agentId);
    if (!registration) return null;
    return registration.transport.ask({
      ...input,
      tool: this.lastTool.get(agentId) ?? null,
      timeoutMs: HUB_ELICITATION_TIMEOUT_MS,
    });
  }

  /** Test hook: drop every registration. */
  reset(): void {
    this.byAgent.clear();
    this.lastTool.clear();
  }
}

export const hubElicitationRouter = new HubElicitationRegistry();

/**
 * Asks the Hub for an agent it owns.
 *
 * @returns The normalized answer, or null when this agent is not a Hub agent
 */
export function forwardHubElicitation(
  agentId: string | undefined,
  input: { server: string; message: string; requestedSchema: unknown },
): Promise<HubElicitationAnswer> | null {
  return hubElicitationRouter.ask(agentId, input);
}

/**
 * Stops waiting for an agent's open confirmation.
 *
 * @param agentId - Agent the confirmation belongs to
 * @param reason - Why the daemon stopped waiting
 * @returns Nothing.
 */
export function cancelHubElicitation(agentId: string, reason: string): void {
  hubElicitationRouter.cancelAgent(agentId, reason);
}

/** Shapes an answer as the `elicitation/create` result an MCP server expects. */
export function acpElicitResult(answer: HubElicitationAnswer): Record<string, unknown> {
  return answer.action === "accept"
    ? { action: "accept", content: answer.content }
    : { action: answer.action };
}
