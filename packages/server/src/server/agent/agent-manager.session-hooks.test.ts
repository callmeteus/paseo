import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createTestLogger } from "../../test-utils/test-logger.js";
import { AgentManager, SessionHookBlockedError } from "./agent-manager.js";
import type {
  AgentCapabilityFlags,
  AgentClient,
  AgentLaunchContext,
  AgentPersistenceHandle,
  AgentPromptInput,
  AgentProvider,
  AgentRunResult,
  AgentSession,
  AgentSessionConfig,
  AgentStreamEvent,
} from "./agent-sdk-types.js";
import type { SessionHookService } from "../session-hooks/service.js";
import type { SessionHookEvent } from "../session-hooks/events.js";

const logger = createTestLogger();

const CAPABILITIES: AgentCapabilityFlags = {
  supportsStreaming: false,
  supportsSessionPersistence: false,
  supportsSessionListing: true,
  supportsDynamicModes: false,
  supportsMcpServers: false,
  supportsReasoningStream: false,
  supportsToolInvocations: false,
};

interface ObservedCall {
  event: SessionHookEvent;
  prompt?: string;
}

function createHookService(observed: ObservedCall[], blockPrompt = false): SessionHookService {
  return {
    async runNative() {
      return { continue: true };
    },
    async runObserved(input) {
      observed.push({
        event: input.event,
        prompt: typeof input.extra?.prompt === "string" ? input.extra.prompt : undefined,
      });
      if (blockPrompt && input.event === "UserPromptSubmit") {
        return { blocked: true, continue: false, reason: "blocked by policy" };
      }
      return { blocked: false, continue: true };
    },
  };
}

class HookTestSession implements AgentSession {
  readonly id = randomUUID();
  readonly capabilities = CAPABILITIES;
  startTurnCount = 0;
  private readonly subscribers = new Set<(event: AgentStreamEvent) => void>();

  constructor(
    readonly provider: AgentProvider,
    private readonly config: AgentSessionConfig,
  ) {}

  async run(): Promise<AgentRunResult> {
    return { sessionId: this.id, finalText: "", timeline: [] };
  }

  async startTurn(_prompt: AgentPromptInput): Promise<{ turnId: string }> {
    this.startTurnCount += 1;
    const turnId = `turn-${this.startTurnCount}`;
    setTimeout(() => {
      this.push({ type: "turn_started", provider: this.provider, turnId });
      this.push({ type: "turn_completed", provider: this.provider, turnId });
    }, 0);
    return { turnId };
  }

  subscribe(callback: (event: AgentStreamEvent) => void): () => void {
    this.subscribers.add(callback);
    return () => {
      this.subscribers.delete(callback);
    };
  }

  private push(event: AgentStreamEvent): void {
    for (const callback of this.subscribers) callback(event);
  }

  async *streamHistory(): AsyncGenerator<AgentStreamEvent> {}

  async getRuntimeInfo() {
    return {
      provider: this.provider,
      sessionId: this.id,
      model: this.config.model ?? null,
      modeId: this.config.modeId ?? null,
    };
  }

  async getAvailableModes() {
    return [];
  }

  async getCurrentMode() {
    return null;
  }

  async setMode(): Promise<void> {}

  async setDaemonAppendSystemPrompt(): Promise<void> {}

  getPendingPermissions() {
    return [];
  }

  async respondToPermission(): Promise<void> {}

  describePersistence() {
    return { provider: this.provider, sessionId: this.id, metadata: { ...this.config } };
  }

  async interrupt(): Promise<void> {}

  async close(): Promise<void> {}
}

class HookTestClient implements AgentClient {
  readonly capabilities: AgentCapabilityFlags;
  readonly launchContexts: Array<AgentLaunchContext | undefined> = [];
  readonly sessions: HookTestSession[] = [];

  constructor(
    readonly provider: AgentProvider,
    capabilities: Partial<AgentCapabilityFlags> = {},
  ) {
    this.capabilities = { ...CAPABILITIES, ...capabilities };
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async createSession(
    config: AgentSessionConfig,
    launchContext?: AgentLaunchContext,
  ): Promise<AgentSession> {
    this.launchContexts.push(launchContext);
    const session = new HookTestSession(this.provider, config);
    this.sessions.push(session);
    return session;
  }

  async resumeSession(
    _handle: AgentPersistenceHandle,
    overrides?: Partial<AgentSessionConfig>,
    launchContext?: AgentLaunchContext,
  ): Promise<AgentSession> {
    this.launchContexts.push(launchContext);
    return new HookTestSession(this.provider, {
      provider: this.provider,
      cwd: overrides?.cwd ?? process.cwd(),
    });
  }

  async fetchCatalog() {
    return {
      models: [{ provider: this.provider, id: "test-model", label: "Test", isDefault: true }],
      modes: [],
    };
  }
}

async function drain(generator: AsyncGenerator<AgentStreamEvent>): Promise<AgentStreamEvent[]> {
  const events: AgentStreamEvent[] = [];
  for await (const event of generator) events.push(event);
  return events;
}

test("observed session hooks fire on open, prompt, and close", async () => {
  const workdir = mkdtempSync(join(tmpdir(), "session-hooks-observed-"));
  const observed: ObservedCall[] = [];
  const client = new HookTestClient("codex");
  const manager = new AgentManager({
    clients: { codex: client },
    logger,
    sessionHooks: createHookService(observed),
  });
  try {
    const agent = await manager.createAgent({ provider: "codex", cwd: workdir }, undefined, {
      workspaceId: undefined,
    });
    expect(observed.map((call) => call.event)).toEqual(["SessionStart"]);
    expect(client.launchContexts[0]?.sessionHooks).toBeDefined();

    await drain(manager.streamAgent(agent.id, "hello world"));
    expect(observed.map((call) => call.event)).toEqual([
      "SessionStart",
      "UserPromptSubmit",
      "Stop",
    ]);
    expect(observed[1]?.prompt).toBe("hello world");
    expect(client.sessions[0]?.startTurnCount).toBe(1);

    await manager.closeAgent(agent.id);
    expect(observed.map((call) => call.event)).toEqual([
      "SessionStart",
      "UserPromptSubmit",
      "Stop",
      "SessionEnd",
    ]);
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});

test("observed UserPromptSubmit can block the prompt before startTurn", async () => {
  const workdir = mkdtempSync(join(tmpdir(), "session-hooks-block-"));
  const observed: ObservedCall[] = [];
  const client = new HookTestClient("codex");
  const manager = new AgentManager({
    clients: { codex: client },
    logger,
    sessionHooks: createHookService(observed, true),
  });
  let agentId: string | undefined;
  try {
    const agent = await manager.createAgent({ provider: "codex", cwd: workdir }, undefined, {
      workspaceId: undefined,
    });
    agentId = agent.id;
    await expect(drain(manager.streamAgent(agent.id, "rm -rf /"))).rejects.toBeInstanceOf(
      SessionHookBlockedError,
    );
    expect(client.sessions[0]?.startTurnCount).toBe(0);
    expect(observed.map((call) => call.event)).toEqual(["SessionStart", "UserPromptSubmit"]);
    expect(manager.getTimeline(agent.id)).toContainEqual(
      expect.objectContaining({
        type: "assistant_message",
        text: expect.stringContaining("blocked by policy"),
      }),
    );
  } finally {
    if (agentId) await manager.closeAgent(agentId);
    rmSync(workdir, { recursive: true, force: true });
  }
});

test("native session-hook providers skip observed delivery and still receive the proxy port", async () => {
  const workdir = mkdtempSync(join(tmpdir(), "session-hooks-native-"));
  const observed: ObservedCall[] = [];
  const client = new HookTestClient("claude", { supportsNativeSessionHooks: true });
  const manager = new AgentManager({
    clients: { claude: client },
    logger,
    sessionHooks: createHookService(observed),
  });
  try {
    const agent = await manager.createAgent({ provider: "claude", cwd: workdir }, undefined, {
      workspaceId: undefined,
    });
    expect(client.launchContexts[0]?.sessionHooks).toBeDefined();
    expect(observed).toEqual([]);

    await drain(manager.streamAgent(agent.id, "hello"));
    expect(observed).toEqual([]);
    expect(client.sessions[0]?.startTurnCount).toBe(1);

    await manager.closeAgent(agent.id);
    expect(observed).toEqual([]);
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});
