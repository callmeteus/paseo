import { describe, expect, test } from "vitest";
import { createTestLogger } from "../../test-utils/test-logger.js";
import { parseHookGroups } from "./config.js";
import { createSessionHookService } from "./service.js";

const agent = {
  agentId: "agent-1",
  workspaceId: "ws-1",
  provider: "codex",
  cwd: "/tmp/project",
};

describe("createSessionHookService", () => {
  test("runs matching observed commands and can block a prompt", async () => {
    const executed: string[] = [];
    const service = createSessionHookService({
      paseoHome: "/tmp/paseo",
      logger: createTestLogger(),
      loadGroups: () =>
        parseHookGroups({
          UserPromptSubmit: [{ hooks: [{ type: "command", command: "block-prompt" }] }],
        }),
      executor: {
        async run(input) {
          executed.push(input.command);
          return {
            exitCode: 2,
            stdout: "",
            stderr: "blocked by policy",
            timedOut: false,
          };
        },
      },
    });

    const result = await service.runObserved({
      event: "UserPromptSubmit",
      agent,
      extra: { prompt: "rm -rf /" },
    });
    expect(executed).toEqual(["block-prompt"]);
    expect(result).toMatchObject({ blocked: true, continue: false, reason: "blocked by policy" });
  });

  test("native PreToolUse matchers see the tool name from the harness payload", async () => {
    const executed: string[] = [];
    const service = createSessionHookService({
      paseoHome: "/tmp/paseo",
      logger: createTestLogger(),
      loadGroups: () =>
        parseHookGroups({
          PreToolUse: [
            { matcher: "Bash", hooks: [{ type: "command", command: "echo bash" }] },
            { matcher: "Read", hooks: [{ type: "command", command: "echo read" }] },
          ],
        }),
      executor: {
        async run(input) {
          executed.push(input.command);
          return { exitCode: 0, stdout: "", stderr: "", timedOut: false };
        },
      },
    });

    await service.runNative({
      event: "PreToolUse",
      payload: { hook_event_name: "PreToolUse", tool_name: "Bash", cwd: "/repo" },
      signal: new AbortController().signal,
      agent: { ...agent, provider: "claude", cwd: "/repo" },
    });
    expect(executed).toEqual(["echo bash"]);
  });
});
