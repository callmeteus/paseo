import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { createTempDirSync } from "../../test-utils/temp-dir.js";
import { interpretHookCommand, runHookCommands } from "./runner.js";

const agent = {
  agentId: "agent-1",
  workspaceId: "ws-1",
  provider: "codex",
  cwd: process.cwd(),
};

describe("interpretHookCommand", () => {
  test("exit 2 blocks", () => {
    expect(
      interpretHookCommand(
        { exitCode: 2, stdout: "", stderr: "nope\n", timedOut: false },
        "PreToolUse",
      ),
    ).toEqual({
      blocked: true,
      continue: false,
      decision: "block",
      reason: "nope",
    });
  });

  test("JSON continue false blocks", () => {
    expect(
      interpretHookCommand(
        {
          exitCode: 0,
          stdout: JSON.stringify({ continue: false, reason: "denied" }),
          stderr: "",
          timedOut: false,
        },
        "UserPromptSubmit",
      ),
    ).toMatchObject({
      blocked: true,
      continue: false,
      reason: "denied",
    });
  });

  test("nonzero exit other than 2 does not block", () => {
    expect(
      interpretHookCommand({ exitCode: 1, stdout: "", stderr: "fail", timedOut: false }, "Stop"),
    ).toEqual({ blocked: false, continue: true });
  });
});

describe("runHookCommands", () => {
  test("runs a real command with JSON stdin and env", async () => {
    const directory = createTempDirSync("session-hook-run-");
    const outputPath = join(directory, "hook.json");
    const script = join(directory, "hook.mjs");
    writeFileSync(
      script,
      `import { readFileSync, writeFileSync } from "node:fs";
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
writeFileSync(${JSON.stringify(outputPath)}, JSON.stringify({
  stdin: Buffer.concat(chunks).toString("utf8"),
  event: process.env.PASEO_HOOK_EVENT,
  delivery: process.env.PASEO_HOOK_DELIVERY,
  agent: process.env.PASEO_AGENT_ID,
}));
`,
    );

    const result = await runHookCommands({
      commands: [{ command: `node ${JSON.stringify(script)}`, timeoutMs: 5000 }],
      event: "Stop",
      delivery: "observed",
      agent: { ...agent, cwd: directory },
      stdin: JSON.stringify({ hello: "world" }),
    });

    expect(result).toEqual({ blocked: false, continue: true });
    const captured = JSON.parse(readFileSync(outputPath, "utf8")) as {
      stdin: string;
      event: string;
      delivery: string;
      agent: string;
    };
    expect(JSON.parse(captured.stdin)).toEqual({ hello: "world" });
    expect(captured).toMatchObject({
      event: "Stop",
      delivery: "observed",
      agent: "agent-1",
    });
  });
});
