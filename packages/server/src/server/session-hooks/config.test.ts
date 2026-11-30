import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_HOOK_TIMEOUT_SECONDS,
  loadSessionHookGroups,
  parseHookGroups,
  selectHookCommands,
} from "./config.js";

describe("parseHookGroups", () => {
  test("reads Claude-style matcher groups and default timeout", () => {
    const groups = parseHookGroups({
      PreToolUse: [
        {
          matcher: "Bash",
          hooks: [{ type: "command", command: "echo bash", timeout: 5 }],
        },
      ],
    });
    expect(groups.PreToolUse).toEqual([
      {
        matcher: "Bash",
        commands: [{ command: "echo bash", timeoutMs: 5000 }],
      },
    ]);
    expect(groups.Stop).toEqual([]);
  });

  test("ignores unknown events and non-command hooks", () => {
    const groups = parseHookGroups({
      NotAnEvent: [{ hooks: [{ type: "command", command: "echo no" }] }],
      Stop: [
        { hooks: [{ type: "prompt", command: "nope" }] },
        { hooks: [{ type: "command", command: "echo yes" }] },
      ],
    });
    expect(groups.Stop).toEqual([
      {
        matcher: null,
        commands: [{ command: "echo yes", timeoutMs: DEFAULT_HOOK_TIMEOUT_SECONDS * 1000 }],
      },
    ]);
  });
});

describe("selectHookCommands", () => {
  const groups = parseHookGroups({
    PreToolUse: [
      { matcher: "Bash|Shell", hooks: [{ type: "command", command: "echo shell" }] },
      { matcher: "Read", hooks: [{ type: "command", command: "echo read" }] },
      { hooks: [{ type: "command", command: "echo all" }] },
    ],
  });

  test("runs matching and unmatched-empty matchers", () => {
    expect(
      selectHookCommands({ groups, event: "PreToolUse", matchValue: "Bash" }).map(
        (command) => command.command,
      ),
    ).toEqual(["echo shell", "echo all"]);
  });

  test("skips an invalid matcher regex", () => {
    const invalid = parseHookGroups({
      PreToolUse: [
        { matcher: "[", hooks: [{ type: "command", command: "echo bad" }] },
        { matcher: "Bash", hooks: [{ type: "command", command: "echo ok" }] },
      ],
    });
    expect(
      selectHookCommands({ groups: invalid, event: "PreToolUse", matchValue: "Bash" }).map(
        (command) => command.command,
      ),
    ).toEqual(["echo ok"]);
  });
});

describe("loadSessionHookGroups", () => {
  test("merges daemon hooks.json with project paseo.json", async () => {
    const root = mkdtempSync(join(tmpdir(), "session-hooks-"));
    const cwd = join(root, "project");
    mkdirSync(cwd);
    writeFileSync(
      join(root, "hooks.json"),
      JSON.stringify({
        hooks: {
          Stop: [{ hooks: [{ type: "command", command: "echo daemon" }] }],
        },
      }),
    );
    writeFileSync(
      join(cwd, "paseo.json"),
      JSON.stringify({
        hooks: {
          Stop: [{ hooks: [{ type: "command", command: "echo project" }] }],
          SessionStart: [{ hooks: [{ type: "command", command: "echo start" }] }],
        },
      }),
    );

    const groups = await loadSessionHookGroups({ paseoHome: root, cwd });
    expect(groups.Stop.map((group) => group.commands[0]?.command)).toEqual([
      "echo daemon",
      "echo project",
    ]);
    expect(groups.SessionStart[0]?.commands[0]?.command).toBe("echo start");
  });

  test("accepts a bare event map in hooks.json", async () => {
    const root = mkdtempSync(join(tmpdir(), "session-hooks-bare-"));
    writeFileSync(
      join(root, "hooks.json"),
      JSON.stringify({
        UserPromptSubmit: [{ hooks: [{ type: "command", command: "echo prompt" }] }],
      }),
    );
    const groups = await loadSessionHookGroups({ paseoHome: root, cwd: root });
    expect(groups.UserPromptSubmit[0]?.commands[0]?.command).toBe("echo prompt");
  });
});
