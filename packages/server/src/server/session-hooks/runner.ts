import { spawnProcess } from "../../utils/spawn.js";
import type { SessionHookCommand } from "./config.js";
import type { SessionHookDelivery, SessionHookEvent } from "./events.js";
import { sessionHookEnv, type SessionHookAgentContext } from "./payload.js";

const MAX_HOOK_OUTPUT_BYTES = 1024 * 1024;

export interface SessionHookCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface SessionHookRunResult {
  blocked: boolean;
  continue: boolean;
  reason?: string;
  decision?: "approve" | "block";
  hookSpecificOutput?: Record<string, unknown>;
}

export interface SessionHookExecutor {
  run(input: {
    command: string;
    cwd: string;
    env: Record<string, string>;
    stdin: string;
    timeoutMs: number;
    signal?: AbortSignal;
  }): Promise<SessionHookCommandResult>;
}

export const spawnSessionHookExecutor: SessionHookExecutor = {
  async run(input) {
    return execHookCommand(input);
  },
};

export async function runHookCommands(input: {
  commands: SessionHookCommand[];
  event: SessionHookEvent;
  delivery: SessionHookDelivery;
  agent: SessionHookAgentContext;
  stdin: string;
  executor?: SessionHookExecutor;
  signal?: AbortSignal;
}): Promise<SessionHookRunResult> {
  const executor = input.executor ?? spawnSessionHookExecutor;
  const env = sessionHookEnv({
    event: input.event,
    delivery: input.delivery,
    agent: input.agent,
  });
  let result: SessionHookRunResult = { blocked: false, continue: true };

  for (const command of input.commands) {
    const executed = await executor.run({
      command: command.command,
      cwd: input.agent.cwd,
      env,
      stdin: input.stdin,
      timeoutMs: command.timeoutMs,
      signal: input.signal,
    });
    result = mergeHookResults(result, interpretHookCommand(executed, input.event));
    if (result.blocked) return result;
  }

  return result;
}

export function interpretHookCommand(
  executed: SessionHookCommandResult,
  event: SessionHookEvent,
): SessionHookRunResult {
  if (executed.timedOut) {
    return { blocked: false, continue: true };
  }
  const parsed = parseHookStdout(executed.stdout);
  if (executed.exitCode === 2) {
    return {
      blocked: true,
      continue: false,
      decision: "block",
      reason: parsed.reason ?? firstLine(executed.stderr) ?? `${event} hook blocked the action`,
      hookSpecificOutput: parsed.hookSpecificOutput,
    };
  }
  if (executed.exitCode !== 0) {
    return { blocked: false, continue: true };
  }
  const continueValue = parsed.continue !== false && parsed.decision !== "block";
  return {
    blocked: !continueValue,
    continue: continueValue,
    decision: parsed.decision,
    reason: parsed.reason ?? parsed.stopReason,
    hookSpecificOutput: parsed.hookSpecificOutput,
  };
}

function mergeHookResults(
  current: SessionHookRunResult,
  next: SessionHookRunResult,
): SessionHookRunResult {
  if (next.blocked) return next;
  return {
    blocked: current.blocked,
    continue: current.continue && next.continue,
    decision: next.decision ?? current.decision,
    reason: next.reason ?? current.reason,
    hookSpecificOutput: next.hookSpecificOutput ?? current.hookSpecificOutput,
  };
}

function parseHookStdout(stdout: string): {
  continue?: boolean;
  decision?: "approve" | "block";
  reason?: string;
  stopReason?: string;
  hookSpecificOutput?: Record<string, unknown>;
} {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const record = parsed as Record<string, unknown>;
    return {
      continue: typeof record.continue === "boolean" ? record.continue : undefined,
      decision:
        record.decision === "approve" || record.decision === "block" ? record.decision : undefined,
      reason: typeof record.reason === "string" ? record.reason : undefined,
      stopReason: typeof record.stopReason === "string" ? record.stopReason : undefined,
      hookSpecificOutput:
        record.hookSpecificOutput &&
        typeof record.hookSpecificOutput === "object" &&
        !Array.isArray(record.hookSpecificOutput)
          ? (record.hookSpecificOutput as Record<string, unknown>)
          : undefined,
    };
  } catch {
    return {};
  }
}

function firstLine(text: string): string | undefined {
  const line = text.trim().split("\n")[0];
  return line && line.length > 0 ? line : undefined;
}

async function execHookCommand(input: {
  command: string;
  cwd: string;
  env: Record<string, string>;
  stdin: string;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<SessionHookCommandResult> {
  const child = spawnProcess(input.command, [], {
    cwd: input.cwd,
    envMode: "external",
    envOverlay: input.env,
    shell: true,
    stdio: ["pipe", "pipe", "pipe"],
    signal: input.signal,
  });

  let stdout = "";
  let stderr = "";
  let timedOut = false;

  child.stdout?.on("data", (chunk: Buffer) => {
    stdout = appendCapped(stdout, chunk);
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = appendCapped(stderr, chunk);
  });

  if (child.stdin) {
    child.stdin.end(input.stdin);
  }

  const timeout = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, input.timeoutMs);

  try {
    const exitCode = await new Promise<number>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve(code ?? 1));
    });
    return {
      exitCode,
      stdout,
      stderr,
      timedOut,
    };
  } catch {
    return {
      exitCode: 1,
      stdout,
      stderr,
      timedOut,
    };
  } finally {
    clearTimeout(timeout);
  }
}

function appendCapped(current: string, chunk: Buffer): string {
  if (current.length >= MAX_HOOK_OUTPUT_BYTES) return current;
  const next = current + chunk.toString("utf8");
  return next.length > MAX_HOOK_OUTPUT_BYTES ? next.slice(0, MAX_HOOK_OUTPUT_BYTES) : next;
}
