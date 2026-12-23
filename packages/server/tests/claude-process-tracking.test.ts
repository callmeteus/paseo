import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import type {
  Options,
  Query,
  SpawnOptions as ClaudeSpawnOptions,
} from "@anthropic-ai/claude-agent-sdk";
import { afterEach, describe, expect, test, vi } from "vitest";

import { createTestLogger } from "../src/test-utils/test-logger.js";
import * as spawnUtils from "../src/utils/spawn.js";
import { ClaudeAgentClient } from "../src/server/agent/providers/claude/agent.js";
import type { ClaudeQueryInput } from "../src/server/agent/providers/claude/query.js";

// A query that stays open with no events, like an idle Claude process waiting on stdin.
function createIdleQueryMock(): Query {
  return {
    next: vi.fn(() => new Promise<never>(() => undefined)),
    return: vi.fn(async () => ({ done: true, value: undefined })),
    interrupt: vi.fn(async () => undefined),
    close: vi.fn(() => undefined),
    setPermissionMode: vi.fn(async () => undefined),
    setModel: vi.fn(async () => undefined),
    applyFlagSettings: vi.fn(async () => undefined),
    supportedModels: vi.fn(async () => [{ value: "opus", displayName: "Opus" }]),
    supportedCommands: vi.fn(async () => []),
    rewindFiles: vi.fn(async () => ({ canRewind: true })),
    [Symbol.asyncIterator]() {
      return this;
    },
  } as Query;
}

function createChildProcessStub(): ChildProcess & { killSignals: (NodeJS.Signals | number)[] } {
  const child = new EventEmitter() as ChildProcess & {
    killSignals: (NodeJS.Signals | number)[];
  };
  child.stderr = new EventEmitter() as ChildProcess["stderr"];
  child.killSignals = [];
  // A real child dies when signalled; without this the teardown waits out its timeouts.
  child.kill = ((signal?: NodeJS.Signals | number) => {
    child.killSignals.push(signal ?? "SIGTERM");
    child.emit("exit", null, typeof signal === "string" ? signal : "SIGTERM");
    return true;
  }) as ChildProcess["kill"];
  return child;
}

const SPAWN_OPTIONS: ClaudeSpawnOptions = {
  command: "node",
  args: ["claude.js"],
  cwd: process.cwd(),
  env: {},
  signal: new AbortController().signal,
};

describe("Claude process tracking", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // The app asks for slash commands and sets the model while a chat opens. Each of those
  // calls used to find no query, launch its own Claude process and overwrite the previous
  // one, which then lived forever with its stdin still held open by the daemon.
  test("concurrent callers share one Claude process", async () => {
    const queryFactory = vi.fn(() => createIdleQueryMock());
    vi.spyOn(spawnUtils, "spawnProcess").mockImplementation(() => createChildProcessStub());
    const client = new ClaudeAgentClient({
      logger: createTestLogger(),
      queryFactory,
      resolveBinary: async () => "/test/claude/bin",
    });
    const session = await client.createSession({ provider: "claude", cwd: process.cwd() });

    try {
      await Promise.all([session.listCommands(), session.listCommands(), session.setModel("opus")]);

      expect(queryFactory).toHaveBeenCalledTimes(1);
    } finally {
      await session.close();
    }
  });

  test("kills a live process the session no longer owns when it spawns the next one", async () => {
    let capturedOptions: Options | undefined;
    const queryFactory = vi.fn(({ options }: ClaudeQueryInput) => {
      capturedOptions = options;
      return createIdleQueryMock();
    });
    const orphan = createChildProcessStub();
    const current = createChildProcessStub();
    vi.spyOn(spawnUtils, "spawnProcess").mockReturnValueOnce(orphan).mockReturnValueOnce(current);
    const client = new ClaudeAgentClient({
      logger: createTestLogger(),
      queryFactory,
      resolveBinary: async () => "/test/claude/bin",
    });
    const session = await client.createSession({ provider: "claude", cwd: process.cwd() });

    try {
      await session.listCommands();
      capturedOptions?.spawnClaudeCodeProcess?.(SPAWN_OPTIONS);
      capturedOptions?.spawnClaudeCodeProcess?.(SPAWN_OPTIONS);
      // The stale process is reaped in the background, so wait for its signal to land.
      await vi.waitFor(() => expect(orphan.killSignals.length).toBeGreaterThan(0));

      expect(current.killSignals).toEqual([]);
    } finally {
      await session.close();
    }
    expect(current.killSignals.length).toBeGreaterThan(0);
  });
});
