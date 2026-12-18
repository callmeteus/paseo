import type { Query } from "@anthropic-ai/claude-agent-sdk";
import type { AgentBackgroundWorkInput } from "../../background-work/index.js";
import { CLAUDE_SUBAGENT_TASK_TYPE, CLAUDE_WORKFLOW_TASK_TYPE } from "./subagents/live-source.js";

export interface ClaudeBackgroundTask {
  task_id: string;
  task_type: string;
  /** The user's `claude` binary can differ from the SDK typings, so this is read defensively. */
  description?: unknown;
}

/** Subagents and workflows already live in the subagents track. */
const SUBAGENT_TASK_TYPES = new Set([CLAUDE_SUBAGENT_TASK_TYPE, CLAUDE_WORKFLOW_TASK_TYPE]);

/** Maps `background_tasks_changed.tasks` to provider-agnostic background work. */
export function toBackgroundWorkInputs(
  tasks: readonly ClaudeBackgroundTask[],
): AgentBackgroundWorkInput[] {
  return tasks
    .filter((task) => !SUBAGENT_TASK_TYPES.has(task.task_type))
    .map((task) => ({
      id: task.task_id,
      kind: toKind(task.task_type),
      canStop: task.task_type === "local_bash",
      description: readDescription(task.description),
    }));
}

/** The inventory owner refines shell entries when launch metadata identifies a monitor. */
function toKind(taskType: string): string {
  if (taskType === "local_bash") return "shell";
  return "other";
}

function readDescription(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Reads a background shell or Monitor task's console tail through the SDK query. The
 * `getTaskOutput` control method exists on the runtime class but is not declared on the public
 * `Query` interface, so feature-detect it and validate the response shape.
 */
export async function readClaudeTaskOutput(
  query: Query,
  taskId: string,
): Promise<{ output: string; truncated: boolean }> {
  if (!("getTaskOutput" in query) || typeof query.getTaskOutput !== "function")
    throw new Error("Background work output is unavailable");
  const result: unknown = await Reflect.apply(query.getTaskOutput, query, [taskId]);
  if (
    typeof result !== "object" ||
    result === null ||
    !("output" in result) ||
    typeof result.output !== "string" ||
    !("truncated" in result) ||
    typeof result.truncated !== "boolean"
  ) {
    throw new Error("Background work output is unavailable");
  }
  return { output: result.output, truncated: result.truncated };
}
