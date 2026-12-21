import { MAX_EXPLICIT_AGENT_TITLE_CHARS } from "@getpaseo/protocol/agent-title-limits";
import { expandInlineChips } from "@getpaseo/protocol/inline-chip";
import type { FirstAgentContext } from "@getpaseo/protocol/messages";
import { goalInstructionCorpus, parseGoalCommand } from "./agent-goal.js";
import { workflowInstructionCorpus } from "./workflow-modes.js";

const MAX_INITIAL_AGENT_TITLE_CHARS = Math.min(60, MAX_EXPLICIT_AGENT_TITLE_CHARS);
const WORKFLOW_BLOCK = /<paseo-workflow>\n[\s\S]*?\n<\/paseo-workflow>\s*/g;
const GOAL_BLOCK = /<paseo-goal>\n([\s\S]*?)\n<\/paseo-goal>\s*/g;
const CURSOR_RULES_BLOCK = /<cursor-rules>[\s\S]*?<\/cursor-rules>\s*/g;
const TITLE_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "uma",
  "para",
  "com",
  "que",
  "por",
  "dos",
  "das",
  "nos",
  "nas",
  "pelo",
  "pela",
]);

let instructionCorpus: string | null = null;

function instructionText(): string {
  if (!instructionCorpus) {
    instructionCorpus = `${workflowInstructionCorpus()}\n${goalInstructionCorpus()}`
      .toLowerCase()
      .replace(/\s+/g, " ");
  }
  return instructionCorpus;
}

/**
 * True when a title is a slice of the Paseo plan/workflow instructions or the
 * goal-tracking boilerplate. The user's task, including a goal objective, is not.
 */
export function isInstructionDerivedTitle(title: string): boolean {
  const normalized = title.trim().toLowerCase().replace(/\s+/g, " ");
  if (normalized.length < 12) return false;
  return instructionText().includes(normalized);
}

function foldTitleText(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function significantTitleTokens(value: string): Set<string> {
  const tokens = foldTitleText(value)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0);
  return new Set(
    tokens.filter(
      (token) => (token.length >= 3 || /\d/.test(token)) && !TITLE_STOPWORDS.has(token),
    ),
  );
}

/**
 * True when a generated or provider title still names the user's task.
 * Project rules and workspace files can leak into a naming model; a title
 * that shares no content word with the prompt is that leak, not the chat.
 */
export function isGroundedChatTitle(title: string, source: string): boolean {
  const sourceTokens = significantTitleTokens(source);
  const foldedTitle = foldTitleText(title);
  const foldedSource = foldTitleText(source).trim();
  if (sourceTokens.size === 0) {
    return (
      foldedSource.length > 0 &&
      (foldedTitle.includes(foldedSource) || foldedSource.includes(foldedTitle.trim()))
    );
  }
  const titleTokens = significantTitleTokens(title);
  for (const token of sourceTokens) {
    if (titleTokens.has(token) || foldedTitle.includes(token)) {
      return true;
    }
  }
  return false;
}

function goalObjective(body: string): string | null {
  const line = body
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith("Goal:"));
  const objective = line?.slice("Goal:".length).trim();
  return objective ? objective : null;
}

/**
 * The task a title should name. Workflow blocks and goal-tracking instructions
 * are removed. A goal objective stays, and so does the user's own text.
 */
export function promptTextForTitle(prompt: string): string {
  const objectives: string[] = [];
  // Chips are stored as serialized atoms in the submitted text. Decode them so
  // a leading paste chip names the chat from its body instead of its JSON.
  const decoded = expandInlineChips(prompt, "prompt");
  const withoutCursorRules = decoded.replace(CURSOR_RULES_BLOCK, "");
  const withoutWorkflow = withoutCursorRules.replace(WORKFLOW_BLOCK, "");
  const withoutGoal = withoutWorkflow.replace(GOAL_BLOCK, (_match, body: string) => {
    const objective = goalObjective(body);
    if (objective) objectives.push(objective);
    return "";
  });
  const command = parseGoalCommand(withoutGoal);
  const task = command?.kind === "set" ? command.objective : withoutGoal.trim();
  const objective = objectives.filter((entry) => entry.length > 0).join("\n");
  if (objective && task) return `${objective}\n\n${task}`;
  return objective || task;
}

/**
 * Provisional title from a prompt that has no stored name.
 * Uses the first non-empty line of the task, collapses spaces, and cuts at 60 characters.
 */
export function deriveInitialAgentTitle(prompt: string): string | null {
  const lines = promptTextForTitle(prompt)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);
  for (const line of lines) {
    if (isInstructionDerivedTitle(line)) continue;
    const clamped = line.slice(0, MAX_INITIAL_AGENT_TITLE_CHARS).trim();
    if (clamped.length > 0 && !isInstructionDerivedTitle(clamped)) return clamped;
  }
  return null;
}

export function resolveCreateAgentTitles(options: {
  configTitle?: string | null;
  initialPrompt?: string | null;
}): { explicitTitle: string | null; provisionalTitle: string | null } {
  const explicitTitle =
    typeof options.configTitle === "string" && options.configTitle.trim().length > 0
      ? options.configTitle.trim()
      : null;
  const trimmedPrompt = options.initialPrompt?.trim();
  const provisionalTitle =
    explicitTitle ?? (trimmedPrompt ? deriveInitialAgentTitle(trimmedPrompt) : null);

  return {
    explicitTitle,
    provisionalTitle,
  };
}

export function resolveFirstAgentPromptTitle(firstAgentContext?: FirstAgentContext): string | null {
  return (
    resolveCreateAgentTitles({
      initialPrompt: firstAgentContext?.prompt,
    }).provisionalTitle ?? null
  );
}

/** One workspace agent whose visible name follows the chat title. */
export interface ChatTitleTarget {
  id: string;
  title: string | null;
}

/** The workspace, its tab, and its agents after one chat title is applied. */
export interface AppliedChatTitle {
  workspaceTitle: string | null;
  /**
   * The name shown for the workspace tab. Always the same string as
   * `workspaceTitle`, so the tab and the sidebar cannot diverge.
   */
  tabTitle: string | null;
  agents: ChatTitleTarget[];
  /** True when the workspace name is the generated title. */
  wroteGeneratedTitle: boolean;
}

function normalizeChatTitle(title: string | null | undefined): string | null {
  if (typeof title !== "string") {
    return null;
  }
  const trimmed = title.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * A name still follows the chat title when it was never set, it is still the
 * opening prompt, it is still the previous title this flow wrote, or it is the
 * workspace title. The last case covers a second agent in an existing workspace:
 * `adoptWorkspaceTitleForAgent` stamps it with the workspace name, and after a
 * daemon restart the in-memory prompt/previous title maps no longer recognise
 * that stamp. Without it, the title the provider generates for this chat never
 * reaches the tab and it stays showing the workspace name forever.
 */
function followsGeneratedChatTitle(
  current: string | null,
  promptTitle: string | null,
  previousTitle: string | null,
  workspaceTitle?: string | null,
): boolean {
  if (!current) {
    return true;
  }
  if (promptTitle !== null && current === promptTitle) {
    return true;
  }
  if (previousTitle !== null && current === previousTitle) {
    return true;
  }
  return workspaceTitle !== null && current === workspaceTitle;
}

/**
 * Applies the title a model already produced for the chat.
 *
 * The workspace and its tab share that name. An agent whose name is empty,
 * still the opening prompt, or still the previous title this flow wrote takes
 * the same name, so OpenCode, Cloud, and the other providers leave the prompt
 * prefix when the title arrives. A later title replaces the previous shared
 * name. A name that was set to something else is left alone, and an agent that
 * still follows the chat title then adopts the workspace name so the tab
 * matches it. An empty generated title does not invent a name from the prompt:
 * the caller keeps the current titles, and the UI can show its existing fallback.
 */
export function applyGeneratedChatTitle(input: {
  generatedTitle: string | null;
  promptTitle: string | null;
  /** The last title this flow wrote for the workspace. */
  previousTitle?: string | null;
  workspaceTitle: string | null;
  agentTitles: readonly ChatTitleTarget[];
  /** Only this agent may adopt the generated title via the workspace-name fallback. */
  reportingAgentId?: string | null;
}): AppliedChatTitle {
  const generated = normalizeChatTitle(input.generatedTitle);
  const promptTitle = normalizeChatTitle(input.promptTitle);
  const previousTitle = normalizeChatTitle(input.previousTitle);
  const workspaceTitle = normalizeChatTitle(input.workspaceTitle);
  const agents = input.agentTitles.map((agent) => ({
    id: agent.id,
    title: normalizeChatTitle(agent.title),
  }));

  if (!generated) {
    return {
      workspaceTitle,
      tabTitle: workspaceTitle,
      agents,
      wroteGeneratedTitle: false,
    };
  }

  const nextWorkspace = followsGeneratedChatTitle(workspaceTitle, promptTitle, previousTitle)
    ? generated
    : workspaceTitle;

  return {
    workspaceTitle: nextWorkspace,
    tabTitle: nextWorkspace,
    wroteGeneratedTitle: nextWorkspace === generated,
    agents: agents.map((agent) => {
      // The workspace-name fallback is scoped to the agent that reported this title.
      // Other agents in the workspace can carry the same stamp (every new agent gets
      // it), so matching them here would rename several tabs from one title event.
      const agentWorkspaceTitle =
        input.reportingAgentId && agent.id === input.reportingAgentId ? workspaceTitle : null;
      if (
        !followsGeneratedChatTitle(agent.title, promptTitle, previousTitle, agentWorkspaceTitle)
      ) {
        return agent;
      }
      // An agent still carrying the workspace title follows this chat's own
      // generated title, which can differ from the workspace's established name.
      // `adoptWorkspaceTitleForAgent` stamps the workspace name onto every agent
      // created after it, and after a daemon restart that stamp is the only
      // remaining link between the agent and the title the provider later emits.
      const next =
        agentWorkspaceTitle !== null && agent.title === agentWorkspaceTitle
          ? generated
          : (nextWorkspace ?? generated);
      return { id: agent.id, title: next };
    }),
  };
}

/**
 * The chat title a workspace should show when it has no title of its own.
 * The newest live chat wins. An archived chat is used only when nothing live
 * has a title, so archiving the chat does not send the row back to the branch.
 */
export function selectWorkspaceSessionTitle(
  agents: readonly {
    title?: string | null;
    updatedAt?: string | null;
    internal?: boolean;
    archivedAt?: string | null;
    background?: boolean;
  }[],
): string | null {
  const live = pickWorkspaceSessionTitle(agents.filter((agent) => !agent.archivedAt));
  return live ?? pickWorkspaceSessionTitle(agents);
}

function pickWorkspaceSessionTitle(
  agents: readonly {
    title?: string | null;
    updatedAt?: string | null;
    internal?: boolean;
    archivedAt?: string | null;
    background?: boolean;
  }[],
): string | null {
  let best: { title: string; updatedAt: number } | null = null;
  for (const agent of agents) {
    if (agent.internal === true || agent.background === true) continue;
    const title = typeof agent.title === "string" ? agent.title.trim() : "";
    if (!title || isInstructionDerivedTitle(title)) continue;
    const parsed = agent.updatedAt ? Date.parse(agent.updatedAt) : 0;
    const updatedAt = Number.isNaN(parsed) ? 0 : parsed;
    if (!best || updatedAt >= best.updatedAt) best = { title, updatedAt };
  }
  return best?.title ?? null;
}
