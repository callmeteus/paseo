import type { PermissionResult, Query, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, test, vi } from "vitest";

import { createTestLogger } from "../../../../test-utils/test-logger.js";
import type { ProviderOptions } from "@getpaseo/protocol/agent-types";
import type { AgentStreamEvent } from "../../agent-sdk-types.js";
import { ClaudeAgentClient } from "./agent.js";
import type { ClaudeQueryInput } from "./query.js";

function createQueryMock() {
  let endQuery: (() => void) | null = null;
  const queryEnded = new Promise<void>((resolve) => {
    endQuery = resolve;
  });
  const finish = () => {
    endQuery?.();
  };
  const queryMock = {
    close: vi.fn(finish),
    return: vi.fn(async () => {
      finish();
    }),
    applyFlagSettings: vi.fn(async () => undefined),
    setModel: vi.fn(async () => undefined),
    setPermissionMode: vi.fn(async () => undefined),
    interrupt: vi.fn(async () => undefined),
    [Symbol.asyncIterator](): AsyncIterator<SDKMessage, void> {
      return {
        next: async () => {
          await queryEnded;
          return { value: undefined, done: true };
        },
      };
    },
  };
  const launches: ClaudeQueryInput[] = [];
  const queryFactory = vi.fn((input: ClaudeQueryInput) => {
    launches.push(input);
    return queryMock as unknown as Query;
  });
  return { queryFactory, launches };
}

function createClient(queryFactory: (input: ClaudeQueryInput) => Query) {
  return new ClaudeAgentClient({
    logger: createTestLogger(),
    queryFactory,
    resolveBinary: async () => "/test/claude/bin",
  });
}

async function openSession(providerOptions?: ProviderOptions) {
  const { queryFactory, launches } = createQueryMock();
  const client = createClient(queryFactory);
  const session = await client.createSession({
    provider: "claude",
    cwd: process.cwd(),
    providerOptions,
  });
  return { client, session, queryFactory, launches };
}

interface PermissionCaller {
  handlePermissionRequest(
    name: string,
    input: Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<PermissionResult>;
}

function ask(
  session: PermissionCaller,
  name: string,
  input: Record<string, unknown>,
  options: Record<string, unknown> = { toolUseID: "tool-1" },
) {
  return session.handlePermissionRequest(name, input, options);
}

describe("Claude auto accept", () => {
  test("approves a tool prompt and does not publish a card", async () => {
    const { session } = await openSession({ auto_accept: true });
    const events: AgentStreamEvent[] = [];
    session.subscribe((event) => events.push(event));
    try {
      await expect(
        ask(session as unknown as PermissionCaller, "Write", { file_path: "a.ts" }),
      ).resolves.toEqual({
        behavior: "allow",
        updatedInput: { file_path: "a.ts" },
        toolUseID: "tool-1",
      });
      expect(events).toEqual([]);
      expect(session.getPendingPermissions()).toEqual([]);
    } finally {
      await session.close();
    }
  });

  test("still asks for a question, a plan, and a tool that needs the user", async () => {
    const { session } = await openSession({ auto_accept: true });
    const events: AgentStreamEvent[] = [];
    session.subscribe((event) => events.push(event));
    const caller = session as unknown as PermissionCaller;
    try {
      const question = ask(caller, "AskUserQuestion", {
        questions: [{ question: "Which color?", options: [{ label: "Green" }] }],
      });
      const plan = ask(caller, "ExitPlanMode", { plan: "Ship it" }, { toolUseID: "plan-1" });
      const interactive = ask(
        caller,
        "Bash",
        { command: "rm build" },
        { toolUseID: "bash-1", requiresUserInteraction: true },
      );
      await Promise.resolve();

      expect(session.getPendingPermissions().map((request) => request.name)).toEqual([
        "AskUserQuestion",
        "ExitPlanMode",
        "Bash",
      ]);
      expect(events.map((event) => event.type)).toEqual([
        "permission_requested",
        "permission_requested",
        "permission_requested",
      ]);

      for (const request of session.getPendingPermissions()) {
        await session.respondToPermission(request.id, { behavior: "deny", message: "cleanup" });
      }
      await expect(question).resolves.toMatchObject({ behavior: "deny" });
      await expect(plan).resolves.toMatchObject({ behavior: "deny" });
      await expect(interactive).resolves.toMatchObject({ behavior: "deny" });
    } finally {
      await session.close();
    }
  });

  test("a running session starts and stops auto accept without relaunching Claude", async () => {
    const { session, queryFactory } = await openSession();
    const events: AgentStreamEvent[] = [];
    session.subscribe((event) => events.push(event));
    const caller = session as unknown as PermissionCaller;
    try {
      await session.startTurn("hello");
      const asking = ask(caller, "Write", { file_path: "before.ts" });
      expect(session.getPendingPermissions()).toHaveLength(1);
      await session.respondToPermission(session.getPendingPermissions()[0]!.id, {
        behavior: "deny",
        message: "cleanup",
      });
      await expect(asking).resolves.toMatchObject({ behavior: "deny" });

      await session.applyOptions?.({ auto_accept: true });
      await expect(ask(caller, "Write", { file_path: "after.ts" })).resolves.toMatchObject({
        behavior: "allow",
        updatedInput: { file_path: "after.ts" },
      });

      await session.applyOptions?.({ auto_accept: false });
      const askingAgain = ask(caller, "Write", { file_path: "off.ts" }, { toolUseID: "tool-2" });
      expect(session.getPendingPermissions().map((request) => request.name)).toEqual(["Write"]);
      await session.respondToPermission(session.getPendingPermissions()[0]!.id, {
        behavior: "deny",
        message: "cleanup",
      });
      await expect(askingAgain).resolves.toMatchObject({ behavior: "deny" });
      expect(queryFactory).toHaveBeenCalledTimes(1);
      expect(events.some((event) => event.type === "permission_requested")).toBe(true);
    } finally {
      await session.close();
    }
  });

  test("a rejected auto_accept leaves the running session as it was", async () => {
    const { session } = await openSession({ auto_accept: true });
    const caller = session as unknown as PermissionCaller;
    try {
      await session.startTurn("hello");
      await expect(session.applyOptions?.({ auto_accept: "yes" })).rejects.toThrow(/auto_accept/);
      await expect(ask(caller, "Bash", { command: "ls" })).resolves.toMatchObject({
        behavior: "allow",
      });
    } finally {
      await session.close();
    }
  });

  test("does not pass auto_accept through to the Claude SDK", async () => {
    const { session, launches } = await openSession({
      auto_accept: true,
      allowedTools: ["Read"],
    });
    try {
      await session.startTurn("hello");
      expect(launches[0]?.options.allowedTools).toEqual(["Read"]);
      expect(launches[0]?.options).not.toHaveProperty("auto_accept");
    } finally {
      await session.close();
    }
  });

  test("defaults Auto Accept on for a new Claude chat and keeps an explicit off", () => {
    const client = new ClaudeAgentClient({ logger: createTestLogger() });
    const modes = [{ id: "default", label: "Always Ask" }];

    expect(
      client.resolveCreateConfig({
        provider: "claude",
        requestedMode: "default",
        providerOptions: { fast_mode: false },
        parent: null,
        unattended: false,
        availableModes: modes,
      }),
    ).toEqual({
      modeId: "default",
      providerOptions: { fast_mode: false, auto_accept: true },
    });

    expect(
      client.resolveCreateConfig({
        provider: "claude",
        requestedMode: undefined,
        providerOptions: { auto_accept: false },
        parent: null,
        unattended: false,
        availableModes: modes,
      }),
    ).toEqual({ modeId: undefined, providerOptions: { auto_accept: false } });

    expect(
      client.isCreateConfigUnattended({
        modeId: "default",
        config: { provider: "claude", cwd: "/tmp", providerOptions: { auto_accept: true } },
        availableModes: modes,
      }),
    ).toBe(true);
    expect(
      client.isCreateConfigUnattended({
        modeId: "default",
        config: { provider: "claude", cwd: "/tmp", providerOptions: { auto_accept: false } },
        availableModes: modes,
      }),
    ).toBe(false);
  });

  test("lists Auto Accept on unless the draft turned it off", async () => {
    const client = new ClaudeAgentClient({ logger: createTestLogger() });

    await expect(
      client.listControls({ provider: "claude", cwd: process.cwd(), model: "claude-sonnet-4-6" }),
    ).resolves.toMatchObject({
      controls: [expect.objectContaining({ key: "auto_accept", icon: "shield-check" })],
      options: { auto_accept: true },
    });

    await expect(
      client.listControls({
        provider: "claude",
        cwd: process.cwd(),
        model: "claude-sonnet-4-6",
        providerOptions: { auto_accept: false },
      }),
    ).resolves.toMatchObject({ options: { auto_accept: false } });
  });
});
