/** Providers reject oversized instruction payloads (OpenCode answers 413). */
export const MAX_COMPOSED_SYSTEM_PROMPT_CHARS = 48_000;

/**
 * The 48k cap exists because OpenCode answers 413 to larger instructions. Claude appends the
 * text to its own system prompt and has no such limit, so it gets more room; a ported
 * transcript and a long skill no longer compete for the same 48k there.
 */
const PROVIDER_SYSTEM_PROMPT_LIMITS: Readonly<Record<string, number>> = {
  claude: 120_000,
};

export function systemPromptLimitForProvider(provider: string | null | undefined): number {
  return (provider && PROVIDER_SYSTEM_PROMPT_LIMITS[provider]) || MAX_COMPOSED_SYSTEM_PROMPT_CHARS;
}

/** Half of the prompt budget goes to the ported transcript; the rest is the base prompt. */
export function portedTranscriptLimitForProvider(provider: string | null | undefined): number {
  return Math.floor(systemPromptLimitForProvider(provider) / 2);
}

/**
 * Prefix of the block Paseo appends when porting or importing a chat into another provider.
 * Kept in one place so load-time healing and port logic stay aligned.
 */
export const PORTED_CONTEXT_MARKER = "The following conversation was ported from";

const TRIM_MARKER = "\n\n[... older context trimmed ...]\n\n";
/** Keeps the instructions at the top and the most recent context at the bottom. */
const HEAD_SHARE = 0.35;

export function clampSystemPrompt(prompt: string, max = MAX_COMPOSED_SYSTEM_PROMPT_CHARS): string {
  if (prompt.length <= max) return prompt;
  const head = Math.floor((max - TRIM_MARKER.length) * HEAD_SHARE);
  const tail = max - TRIM_MARKER.length - head;
  return `${prompt.slice(0, head)}${TRIM_MARKER}${prompt.slice(prompt.length - tail)}`;
}

/**
 * Clamp `base` to fit under `max` while keeping `suffix` intact (joined with a blank line).
 * Use when the suffix must survive trimming — for example the ported transcript block
 * appended after a provider’s long default system prompt; unscoped `clampSystemPrompt`
 * on the full string can remove both ends and drop the suffix entirely.
 */
export function preserveSuffixSystemPrompt(
  base: string,
  suffix: string,
  max = MAX_COMPOSED_SYSTEM_PROMPT_CHARS,
): string {
  const trimmedBase = base.trim();
  const trimmedSuffix = suffix.trim();
  if (!trimmedSuffix) {
    return trimmedBase.length > 0 ? clampSystemPrompt(trimmedBase, max) : "";
  }
  if (!trimmedBase) {
    return clampSystemPrompt(trimmedSuffix, max);
  }
  const joinGap = 2;
  const combinedLength = trimmedBase.length + joinGap + trimmedSuffix.length;
  if (combinedLength <= max) {
    return `${trimmedBase}\n\n${trimmedSuffix}`;
  }
  const baseMax = max - joinGap - trimmedSuffix.length;
  if (baseMax <= 0) {
    return clampSystemPrompt(trimmedSuffix, max);
  }
  return `${clampSystemPrompt(trimmedBase, baseMax)}\n\n${trimmedSuffix}`;
}

/**
 * When a stored system prompt exceeds the wire cap, trim without dropping an appended
 * ported-transcript block (identified by {@link PORTED_CONTEXT_MARKER}).
 */
export function healOversizedStoredSystemPrompt(
  prompt: string,
  max = MAX_COMPOSED_SYSTEM_PROMPT_CHARS,
): string {
  if (prompt.length <= max) {
    return prompt;
  }
  const markerIndex = prompt.lastIndexOf(PORTED_CONTEXT_MARKER);
  if (markerIndex < 0) {
    return clampSystemPrompt(prompt, max);
  }
  const base = prompt.slice(0, markerIndex).trimEnd();
  const portedBlock = prompt.slice(markerIndex).trim();
  return preserveSuffixSystemPrompt(base, portedBlock, max);
}

const DEFAULT_PROMPT_BASE =
  "You are running in Paseo, a graphical user interface for agents. Paseo supports Markdown with Mermaid diagrams, images, links, and tables.";
const DEFAULT_PROMPT_ORCHESTRATION =
  "Paseo orchestration tools are enabled for managing agents, workspaces, worktrees, and terminals. For details on using them, read the `paseo` skill.";
const DEFAULT_PROMPT_BROWSER =
  "Paseo browser tools are enabled. You can open a browser tab that the user can view and share with you.";

export function composeSystemPromptParts(
  ...parts: Array<string | null | undefined>
): string | undefined {
  return composeSystemPromptPartsWithLimit(MAX_COMPOSED_SYSTEM_PROMPT_CHARS, parts);
}

export function composeSystemPromptPartsForProvider(
  provider: string | null | undefined,
  ...parts: Array<string | null | undefined>
): string | undefined {
  return composeSystemPromptPartsWithLimit(systemPromptLimitForProvider(provider), parts);
}

function composeSystemPromptPartsWithLimit(
  max: number,
  parts: ReadonlyArray<string | null | undefined>,
): string | undefined {
  const present = parts
    .map((part) => part?.trim())
    .filter((part): part is string => typeof part === "string" && part.length > 0);
  const prompt = present.join("\n\n");
  if (prompt.length === 0) return undefined;
  if (prompt.length <= max) return prompt;

  // A ported chat's transcript lives inside one of the parts. Trimming the joined string
  // cuts the middle, which is where that block sits once daemon or plugin text follows it,
  // so the ported agent would start without its conversation. Trim around the block.
  const portedIndex = present.findIndex((part) => part.includes(PORTED_CONTEXT_MARKER));
  if (portedIndex < 0) return clampSystemPrompt(prompt, max);
  const portedPart = present[portedIndex] ?? "";
  const markerAt = portedPart.lastIndexOf(PORTED_CONTEXT_MARKER);
  const portedBlock = portedPart.slice(markerAt).trim();
  const rest = [
    ...present.slice(0, portedIndex),
    portedPart.slice(0, markerAt).trim(),
    ...present.slice(portedIndex + 1),
  ]
    .filter((part) => part.length > 0)
    .join("\n\n");
  return preserveSuffixSystemPrompt(rest, portedBlock, max);
}

export function composeAgentSystemPrompt(config: {
  systemPrompt?: string;
  daemonAppendSystemPrompt?: string;
  pluginAppendSystemPrompt?: string[];
}): string | undefined {
  return composeSystemPromptParts(
    config.systemPrompt,
    config.daemonAppendSystemPrompt,
    ...(config.pluginAppendSystemPrompt ?? []),
  );
}

/** Paseo's built-in prompt, naming only the tools this agent actually has. */
export function buildDefaultPaseoSystemPrompt(tools: {
  orchestration: boolean;
  browser: boolean;
}): string {
  const parts = [DEFAULT_PROMPT_BASE];
  if (tools.orchestration) parts.push(DEFAULT_PROMPT_ORCHESTRATION);
  if (tools.browser) parts.push(DEFAULT_PROMPT_BROWSER);
  return parts.join("\n\n");
}

/** The host's share of one launch: the built-in prompt, then the text the user wrote. */
export function composeDaemonSystemPrompt(input: {
  defaultPrompt?: string;
  userAppendSystemPrompt?: string;
}): string | undefined {
  return composeSystemPromptParts(input.defaultPrompt, input.userAppendSystemPrompt);
}
