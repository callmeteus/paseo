import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, test } from "vitest";

import { readClaudeTaskOutput, toBackgroundWorkInputs } from "./background-work.js";

describe("toBackgroundWorkInputs", () => {
  test("maps shells, drops subagents and workflows", () => {
    expect(
      toBackgroundWorkInputs([
        { task_id: "bash-1", task_type: "local_bash", description: "sleep 20" },
        { task_id: "agent-1", task_type: "local_agent", description: "Explore" },
        { task_id: "wf-1", task_type: "local_workflow", description: "Run the spec workflow" },
        { task_id: "x-1", task_type: "remote_something", description: "  " },
        { task_id: "bash-2", task_type: "local_bash" },
      ]),
    ).toEqual([
      { id: "bash-1", kind: "shell", description: "sleep 20", canStop: true },
      { id: "x-1", kind: "other", description: null, canStop: false },
      { id: "bash-2", kind: "shell", description: null, canStop: true },
    ]);
  });
});

describe("readClaudeTaskOutput", () => {
  test("reads the task output tail from the SDK query", async () => {
    const calls: string[] = [];
    const query = {
      getTaskOutput: async (taskId: string) => {
        calls.push(taskId);
        return { output: "deploy waiting\n", total_bytes: 15, truncated: true };
      },
    } as unknown as Query;

    await expect(readClaudeTaskOutput(query, "bash-1")).resolves.toEqual({
      output: "deploy waiting\n",
      truncated: true,
    });
    expect(calls).toEqual(["bash-1"]);
  });

  test("rejects a query without the control method or with a malformed response", async () => {
    await expect(readClaudeTaskOutput({} as unknown as Query, "bash-1")).rejects.toThrow(
      "Background work output is unavailable",
    );
    await expect(
      readClaudeTaskOutput({ getTaskOutput: async () => ({ output: 1 }) } as unknown as Query, "x"),
    ).rejects.toThrow("Background work output is unavailable");
  });
});
