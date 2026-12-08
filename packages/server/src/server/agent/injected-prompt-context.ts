import { CURSOR_RULES_END, CURSOR_RULES_START } from "./providers/opencode/v2/cursor-rules.mjs";
import { stripWorkflowInstruction } from "./workflow-modes.js";

const CURSOR_RULES_PREFIX = new RegExp(
  `^${escapeRegExp(CURSOR_RULES_START)}[\\s\\S]*?${escapeRegExp(CURSOR_RULES_END)}\\n*`,
);
const MAESTRO_LEDGER_SUFFIX = /\n*\[MAESTRO_LEDGER\]\n[\s\S]*?\n\[\/MAESTRO_LEDGER\]\s*$/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Removes what the daemon wraps around a turn from text a provider echoes back as the
 * user's message.
 *
 * The daemon prepends `<paseo-workflow>` and `<cursor-rules>` and appends the
 * `[MAESTRO_LEDGER]` digest to the provider-facing prompt. Cursor stores that prompt
 * verbatim, so a chat rebuilt from its history (a reload, or porting a closed chat to
 * another provider) showed thousands of characters of rules and ledger as if the user
 * had typed them. Only the anchored prefix and suffix are stripped; a user quoting a
 * tag mid-message keeps their text.
 */
export function stripInjectedPromptContext(text: string): string {
  let current = text;
  for (;;) {
    const next = stripWorkflowInstruction(current).replace(CURSOR_RULES_PREFIX, "");
    if (next === current) break;
    current = next;
  }
  return current.replace(MAESTRO_LEDGER_SUFFIX, "");
}
