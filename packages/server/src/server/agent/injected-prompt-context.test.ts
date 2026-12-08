import { describe, expect, test } from "vitest";

import { stripInjectedPromptContext } from "./injected-prompt-context.js";

const RULES = [
  "<cursor-rules>",
  "Follow these Cursor project rules.",
  "",
  "Rule file: /repo/.cursor/rules/cve-report.mdc",
  "# CVE report",
  "</cursor-rules>",
].join("\n");

const LEDGER = [
  "[MAESTRO_LEDGER]",
  "run.json: {",
  '  "chatId": "fe58d550-1952-44da-b422-4cdb483226fb",',
  '  "phase": "intake",',
  '  "workers": []',
  "}",
  "[/MAESTRO_LEDGER]",
].join("\n");

const WORKFLOW = "<paseo-workflow>\nPlan first.\n</paseo-workflow>";

describe("stripInjectedPromptContext", () => {
  test("removes the Cursor rules the daemon prepends to a turn", () => {
    expect(stripInjectedPromptContext(`${RULES}\n\nfaz em worktree`)).toBe("faz em worktree");
  });

  test("removes the Maestro ledger the daemon appends to a turn", () => {
    expect(stripInjectedPromptContext(`FOCA NO SCALE\n\n${LEDGER}`)).toBe("FOCA NO SCALE");
  });

  test("removes every wrapper when one turn carries all of them", () => {
    expect(
      stripInjectedPromptContext(`${WORKFLOW}\n\n${RULES}\n\nolha o deploy\n\n${LEDGER}`),
    ).toBe("olha o deploy");
    expect(stripInjectedPromptContext(`${RULES}\n\n${WORKFLOW}\n\nolha o deploy`)).toBe(
      "olha o deploy",
    );
  });

  test("keeps a user who quotes a tag in the middle of the message", () => {
    const text = `por que o agente mostra ${RULES} no meio?`;
    expect(stripInjectedPromptContext(text)).toBe(text);
    const ledger = `explica isto:\n\n${LEDGER}\n\nque bloco é esse?`;
    expect(stripInjectedPromptContext(ledger)).toBe(ledger);
  });

  test("leaves a message with no wrapper alone", () => {
    expect(stripInjectedPromptContext("Me lembre em 1h")).toBe("Me lembre em 1h");
  });
});
