import type { AttachedAgentTool, PluginAgentToolsRuntime } from "../plugins/agent-tools.js";
import { ProviderOptionsValidationError } from "./provider-options.js";
import { assertDeniedToolsSupported } from "./denied-tools.js";
import type { AgentToolResult } from "@getpaseo/plugin/server";
import type { RuntimeCleanupCandidate } from "./idle-runtime-cleanup/index.js";
import { AgentNotFoundError, ensureAgentLoaded } from "./agent-loading.js";
import { deleteSideChat } from "./side-chat-store.js";
import { HUB_AUTOMATION_CHAT_INSTRUCTION } from "./tools/hub-automation-tools.js";
import { AgentTurnBusyError, startAgentRun } from "./agent-prompt.js";
import { cursorRulesAddition } from "./providers/opencode/v2/cursor-rules.mjs";
import { crashRecoveryReopensSession, resolveCrashRecovery } from "./agent-crash-recovery.js";
import { persistAcpCreatePlan } from "./providers/acp-create-plan.js";
import { submittedPromptMedia } from "./prompt-attachments.js";
import { promptWithPortedImages } from "./ported-images.js";
import {
  CURSOR_IMPORT_PARENT_SOURCE_ID_LABEL,
  isCursorImportedRecord,
} from "../imports/cursor/import.js";
import {
  defaultCursorProjectsRoot,
  writeBackFinishedCursorImport,
} from "../imports/cursor/transcript-writeback.js";
import { continuesAssistantMessage, projectTimelineRows } from "./timeline-projection.js";
import type { PluginLifecycle } from "../plugins/lifecycle/index.js";
import { describeHookAgent, publishAgentStream } from "../plugins/lifecycle/index.js";
import { observedHookFromStreamEvent } from "../session-hooks/observed.js";
import { promptTextFromBlocks, type SessionHookAgentContext } from "../session-hooks/payload.js";
import type { SessionHookService } from "../session-hooks/service.js";
import type { SessionHookEvent } from "../session-hooks/events.js";
import { applyRecordPatch } from "../record-patch.js";
import type { PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { basename, join, resolve } from "node:path";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import {
  AGENT_LIFECYCLE_STATUSES,
  type AgentLifecycleStatus,
} from "@getpaseo/protocol/agent-lifecycle";
import { parseToolItemLimit } from "@getpaseo/protocol/model-router";
import {
  isForegroundTurnAlreadyActiveError,
  readProviderErrorText,
} from "@getpaseo/protocol/provider-error";
import {
  getParentAgentIdFromLabels,
  hasOpenAgentTab,
  IMPORT_SOURCE_ID_LABEL,
  isDelegatedAgent,
  isOpenAgentTabLabel,
  PARENT_AGENT_ID_LABEL,
} from "@getpaseo/protocol/agent-labels";
import { MULTITASK_TASK_TARGET_LABEL } from "@getpaseo/protocol/multitask-task-target";
import { OPENUI_CHAT_LABEL, OPENUI_SYSTEM_PROMPT } from "@getpaseo/protocol/openui";
import {
  MAESTRO_CHAT_LABEL,
  MAESTRO_SCOPE_LABEL,
  getMaestroScope,
  isMaestroChat,
  maestroChatLabels,
  maestroLedgerRelativePath,
  type MaestroChatMode,
  type MaestroScope,
} from "@getpaseo/protocol/maestro";
import type { MaestroSkillService } from "../maestro/maestro-skill.js";
import type { Logger } from "pino";
import type { ToolPolicy } from "@getpaseo/protocol/agent-types";
import type { ProviderPaseoToolsPolicy } from "@getpaseo/protocol/provider-config";
import { z } from "zod";
import type { TerminalManager } from "../../terminal/terminal-manager.js";

import {
  AgentTurnStartCanceledError,
  getAgentStreamEventTurnId,
  type AgentCapabilityFlags,
  type AgentClient,
  type AgentCreateSessionOptions,
  type AgentResumePurpose,
  type AgentResumeSessionOptions,
  type AgentDraftControls,
  type AgentOptionControl,
  type AgentLaunchContext,
  type AgentSlashCommand,
  type AgentMode,
  type AgentPermissionRequest,
  type AgentPermissionResponse,
  type AgentPermissionResult,
  type AgentPersistenceHandle,
  type AgentProviderNotice,
  type AgentPromptInput,
  type AgentProvider,
  type AgentRunOptions,
  type AgentSteerOptions,
  type AgentRunResult,
  type AgentSession,
  type AgentBackgroundWorkOutput,
  type AgentSessionConfig,
  type McpServerConfig,
  type SteerResult,
  type AgentStreamEvent,
  type AgentTimelineItem,
  type AgentUsage,
  type AgentRuntimeInfo,
  type ImportedTimelineEntry,
  type ImportableProviderSession,
  type ListImportableSessionsOptions,
} from "./agent-sdk-types.js";
import { buildArchivedAgentRecord, type ArchivedStoredAgentRecord } from "./agent-archive.js";
import {
  buildGoalStartPrompt,
  buildGoalAutoContinuationPrompt,
  formatGoalCleared,
  formatGoalComplete,
  formatGoalContinuationLimit,
  formatGoalPaused,
  formatGoalResumed,
  formatGoalStatus,
  formatGoalRewriteFallback,
  GOAL_COMMAND_NAME,
  GOAL_OBJECTIVE_REWRITE_TIMEOUT_MESSAGE,
  GOAL_OBJECTIVE_REWRITE_TIMEOUT_MS,
  isGoalCompleteText,
  isGoalPauseText,
  parseGoalCommand,
  planGoalPrompt,
  withDaemonSlashCommands,
  type AgentGoal,
} from "./agent-goal.js";
import {
  DRAFT_COMMANDS_CACHE_TTL_MS,
  DRAFT_COMMANDS_FAILURE_BACKOFF_MS,
  draftCommandsCacheKey,
  readDraftCommandsCache,
  type DraftCommandsCacheEntry,
} from "./draft-commands-listing.js";
import type { JsonValue, ProviderOptions } from "@getpaseo/protocol/agent-types";
import { toStoredAgentRecord } from "./agent-projections.js";
import {
  applyProviderOptionsPatch,
  exposeFeatureValuesToHook,
  convertLegacyOptions,
  convertLegacyClaudeUltracode,
  MalformedLegacyOptionError,
  resolveAdapter,
  foldHookFeatureValues,
  type ProviderOptionsPatch,
} from "./option-controls.js";
import type { StoredAgentRecord, AgentStorage } from "./agent-storage.js";
import { buildPortedTimelineRows, swapAgentProvider } from "./agent-provider-swap.js";
import type { AgentOwner } from "./agent-owner.js";
import {
  InMemoryAgentTimelineStore,
  type SeedAgentTimelineOptions,
} from "./agent-timeline-store.js";
import type {
  AgentTimelineFetchOptions,
  AgentTimelineFetchResult,
  AgentTimelineRow,
  AgentTimelineStore,
} from "./agent-timeline-store-types.js";
import {
  AGENT_STREAM_COALESCE_DEFAULT_WINDOW_MS,
  AgentStreamCoalescer,
} from "./agent-stream-coalescer.js";
import { limitAgentTimelineItemContent } from "./agent-timeline-content.js";
import { hashMcpAppHtml } from "./mcp-app-html-store.js";
import {
  discardTimelineSnapshot,
  takeTimelineSnapshot,
  writeTimelineSnapshot,
} from "./timeline-snapshots.js";
import {
  AgentRunState,
  type ForegroundPromptStart,
  type ForegroundTurnWaiter,
  type PendingForegroundRun,
} from "./agent-run-state.js";
import { invokeRewindCapability, type RewindMode } from "./rewind/rewind.js";
import {
  isSystemInjectedEnvelope,
  parseAgentMessage,
  parseAgentMessages,
  projectAgentMessages,
} from "./agent-messages/index.js";
import { planSkillPrompt, type SkillTurnPlan } from "./agent-skill.js";
import { isStaleProviderSessionError } from "./stale-provider-session-error.js";
import {
  PASEO_MCP_SERVER_NAME,
  stripInternalPaseoMcpServer,
  withRuntimePaseoMcpServer,
} from "./runtime-mcp-config.js";
import type { McpBridgeManager } from "../mcp/bridge.js";
import { resolveCreateAgentTitles } from "./create-agent-title.js";
import type { PaseoToolCatalogFactory } from "./tools/types.js";
import { hubElicitationRouter } from "../mcp/hub-elicitation.js";
import { isPaseoToolPolicyEnabled } from "./paseo-tool-policy.js";
import {
  answersFromPermissionResponse,
  buildAskUserPermissionRequest,
  type AskUserQuestionInput,
  type AskUserQuestionResult,
} from "./ask-user-question.js";
import { composeWorkflowPrompt, workflowChangeNotice, isWorkflowModeId } from "./workflow-modes.js";
import { stripInjectedPromptContext } from "./injected-prompt-context.js";
import {
  ProviderSubagentStore,
  type ProviderSubagentDescriptor,
  type ProviderSubagentStoreEvent,
} from "./provider-subagents/store.js";
import { syncTaskWorkers } from "./task-worker-sync.js";
import {
  AgentBackgroundWorkStore,
  isDaemonBackgroundWorkItem,
  type AgentBackgroundWorkItem,
  type DaemonBackgroundWorkInput,
  type DaemonBackgroundWorkKey,
} from "./background-work/index.js";
import { withTimeout } from "../../utils/promise-timeout.js";
import { buildSessionConfig, extractAttention } from "../persistence-hooks.js";

const RELOAD_SESSION_CLOSE_TIMEOUT_MS = 3_000;
const INTERRUPT_SESSION_TIMEOUT_MS = 2_000;
const IMPORTABLE_SESSION_LIST_TIMEOUT_MS = 90_000;
const STORED_AGENT_CAPABILITIES: AgentCapabilityFlags = {
  supportsStreaming: false,
  supportsSessionPersistence: true,
  supportsDynamicModes: false,
  supportsMcpServers: false,
  supportsReasoningStream: false,
  supportsToolInvocations: true,
  supportsRewindConversation: false,
  supportsRewindFiles: false,
  supportsRewindBoth: false,
};

type TimeoutResult = "completed" | "timed_out";

function wrapWorkflowInstruction(fragment: string): string {
  return `<paseo-workflow>\n${fragment}\n</paseo-workflow>`;
}

function prependWorkflowInstruction(prompt: AgentPromptInput, fragment: string): AgentPromptInput {
  const block = wrapWorkflowInstruction(fragment);
  if (typeof prompt === "string") {
    return `${block}\n\n${prompt}`;
  }
  return [{ type: "text", text: block }, ...prompt];
}

function prependCursorRules(prompt: AgentPromptInput, block: string): AgentPromptInput {
  if (typeof prompt === "string") {
    return `${block}\n\n${prompt}`;
  }
  return [{ type: "text", text: block }, ...prompt];
}

function cursorRuleVisitedPaths(items: readonly AgentTimelineItem[]): string[] {
  const paths: string[] = [];
  for (const item of items) {
    if (item.type !== "tool_call") continue;
    const detail = item.detail;
    if (detail.type === "read" || detail.type === "edit" || detail.type === "write") {
      paths.push(detail.filePath);
    } else if (detail.type === "shell" && detail.cwd) {
      paths.push(detail.cwd);
    } else if (detail.type === "search" && detail.filePaths) {
      paths.push(...detail.filePaths);
    }
  }
  return paths;
}

function submittedPromptText(prompt: AgentPromptInput): string {
  if (typeof prompt === "string") {
    return prompt;
  }
  return prompt
    .flatMap((block) => (block.type === "text" && !("mimeType" in block) ? [block.text] : []))
    .join("\n")
    .trim();
}

export class AgentManagerShuttingDownError extends Error {
  constructor() {
    super("Agent manager is shutting down");
    this.name = "AgentManagerShuttingDownError";
  }
}

export class AgentRunCancellationError extends Error {
  constructor(agentId: string, action: "reload" | "replace" | "rewind" | "stop") {
    super(
      `Cannot ${action} agent ${agentId} because its active run cancellation was not acknowledged`,
    );
    this.name = "AgentRunCancellationError";
  }
}

export class SessionHookBlockedError extends Error {
  readonly code = "session_hook_blocked";

  constructor(reason: string) {
    super(reason);
    this.name = "SessionHookBlockedError";
  }
}

export type AgentRunCancellationResult =
  | { status: "not_running" }
  | { status: "settled" }
  | { status: "refused" };

/** A session that will run in a directory needs that directory to be there. */
async function assertUsableWorkingDirectory(cwd: string): Promise<void> {
  try {
    const stats = await stat(cwd);
    if (!stats.isDirectory()) {
      throw new Error(`Working directory is not a directory: ${cwd}`);
    }
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      throw new Error(`Working directory does not exist: ${cwd}`, { cause: error });
    }
    if (error instanceof Error) {
      throw error;
    }
    throw new Error(`Failed to access working directory: ${cwd}`, { cause: error });
  }
}

interface StopAgentBackgroundWorkOptions {
  agentId: string;
  itemId: string;
  stopToken: string;
  canManageAutomation?: boolean;
}

async function resolveResumePurpose(
  record: StoredAgentRecord | null,
  requested: AgentResumePurpose | undefined,
  cwd: string,
): Promise<AgentResumePurpose> {
  if (!record) return requested ?? "interactive";
  if (record.archivedAt) return "history";
  if (requested !== "history") return "interactive";
  try {
    await stat(cwd);
    return "interactive";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "history";
    throw error;
  }
}

interface PreparedSessionConfig {
  storedConfig: AgentSessionConfig;
  launchConfig: AgentSessionConfig;
  paseoToolPolicy: ProviderPaseoToolsPolicy | undefined;
}

interface NormalizeConfigOptions {
  resolveDefaultModel?: boolean;
  env?: Record<string, string>;
  /** Defaults to interactive. A history load reads persisted state and runs nothing. */
  purpose?: AgentResumePurpose;
}

interface TimeoutOptions {
  operation: Promise<void>;
  timeoutMs: number;
  onLateError?: (error: unknown) => void;
}

function formatProviderList(providers: readonly string[]): string {
  return providers.length > 0 ? providers.join(", ") : "none";
}

function buildStoredAgentConfig(record: StoredAgentRecord): AgentSessionConfig {
  const config: AgentSessionConfig = {
    provider: record.provider,
    cwd: record.cwd,
  };
  // lastModeId is the last live mode â€” it also covers provider-side switches
  // that never reach record.config.modeId.
  const modeId = record.lastModeId ?? record.config?.modeId;
  if (modeId != null) config.modeId = modeId;
  if (!record.config) {
    return config;
  }
  if (record.config.model != null) config.model = record.config.model;
  if (record.config.thinkingOptionId != null) {
    config.thinkingOptionId = record.config.thinkingOptionId;
  }
  if (record.config.providerOptions != null) {
    config.providerOptions = record.config.providerOptions;
  }
  if (record.config.toolPolicy != null) config.toolPolicy = record.config.toolPolicy;
  if (record.config.systemPrompt != null) {
    config.systemPrompt = record.config.systemPrompt;
  }
  if (record.config.mcpServers != null) config.mcpServers = record.config.mcpServers;
  if (record.config.deniedTools != null) config.deniedTools = record.config.deniedTools;
  return stripInternalPaseoMcpServer(config);
}

function automationIdleTimeoutField(
  options: { idleTimeoutMs?: number } | undefined,
): { idleTimeoutMs: number } | Record<string, never> {
  const idleTimeoutMs = options?.idleTimeoutMs;
  if (idleTimeoutMs === undefined) return {};
  return { idleTimeoutMs };
}

export { AGENT_LIFECYCLE_STATUSES, type AgentLifecycleStatus };
export type {
  AgentTimelineCursor,
  AgentTimelineFetchDirection,
  AgentTimelineFetchOptions,
  AgentTimelineFetchResult,
  AgentTimelineRow,
  AgentTimelineWindow,
} from "./agent-timeline-store-types.js";

export type AgentManagerEvent =
  | { type: "agent_state"; agent: ManagedAgent }
  | { type: "agent_removed"; agentId: string; workspaceId?: string; internal: boolean }
  | { type: "provider_subagent"; event: ProviderSubagentStoreEvent }
  | { type: "background_work"; agentId: string; items: AgentBackgroundWorkItem[] }
  | { type: "timeline_replacement"; agentId: string; epoch: string }
  | {
      /** A submitted prompt was dropped because its turn failed before any output. */
      type: "prompt_dropped";
      agentId: string;
      clientMessageId: string;
      text: string;
    }
  | {
      type: "agent_stream";
      agentId: string;
      event: AgentStreamEvent;
      seq?: number;
      epoch?: string;
      timestamp?: string;
    };

export type AgentSubscriber = (event: AgentManagerEvent) => void;

export interface SubscribeOptions {
  agentId?: string;
  replayState?: boolean;
  /** Receive events for internal agents too. Off by default for global subscribers. */
  includeInternal?: boolean;
}

interface HydrateTimelineOptions {
  force?: boolean;
  broadcast?: boolean | (() => boolean);
  broadcastTimeline?: boolean;
}

interface ReconcileTimelineOptions {
  /** Re-send every appended row to subscribed clients. */
  broadcast?: boolean;
  /** Mark the chat unread when the merge ends on agent output. */
  markUnread?: boolean;
  /** Keep a restored attention reason when history replay is the source of the rows. */
  preserveAttention?: boolean;
}

interface ReconcileTimelineResult {
  appended: number;
  diverged: boolean;
  skipped?: "running" | "diverged";
}

interface ProviderTimelineEntry {
  item: AgentTimelineItem;
  timestamp?: string;
  turnId?: string;
}

/**
 * Minimum gap between provider history reads triggered by opening a chat.
 * Streaming keeps the timeline current in the normal case; this only catches
 * a stream that went silent without the daemon noticing.
 */
const PROVIDER_TIMELINE_SYNC_INTERVAL_MS = 30_000;

export type ImportablePersistedAgentQueryOptions = ListImportableSessionsOptions & {
  /**
   * When set, only providers in this set are scanned, in addition to the
   * built-in importable allowlist + enabled + non-derived rules.
   */
  providerFilter?: Set<string>;
};

export interface ManagedImportableProviderSession extends ImportableProviderSession {
  provider: AgentProvider;
}

export interface ImportableSessionProviderError {
  provider: AgentProvider;
  message: string;
}

export interface ManagedImportableSessionsResult {
  sessions: ManagedImportableProviderSession[];
  providerErrors: ImportableSessionProviderError[];
}

export type AgentAttentionCallback = (params: {
  agentId: string;
  provider: AgentProvider;
  reason: "finished" | "error" | "permission" | "question" | "goal-paused" | "goal-complete";
  /** When the agent's current unread attention started; null when the agent is read. */
  attentionTimestamp: Date | null;
}) => void;

export type AgentArchivedCallback = (agentId: string) => Promise<void> | void;

export interface ProviderAvailability {
  provider: AgentProvider;
  available: boolean;
  error: string | null;
}

interface AgentManagerRescueTimeouts {
  reloadSessionCloseMs?: number;
  interruptSessionMs?: number;
}

interface ProviderEnabledFlag {
  enabled: boolean;
  derivedFromProviderId?: string | null;
  supportsDeniedTools?: boolean;
  applyToolPolicy?: (
    config: AgentSessionConfig,
    toolPolicy: ToolPolicy | undefined,
  ) => AgentSessionConfig;
}
type ProviderEnabledMap = Partial<Record<AgentProvider, ProviderEnabledFlag>>;
type ProviderClientMap = Partial<Record<AgentProvider, AgentClient>>;

export interface CreateAgentOptions {
  labels?: Record<string, string>;
  metadata?: AgentMetadata;
  initialPrompt?: string;
  env?: Record<string, string>;
  persistSession?: boolean;
  initialTitle?: string | null;
  timeline?: AgentTimelineItem[];
  timelineRows?: AgentTimelineRow[];
  timelineNextSeq?: number;
  // undefined is an explicit decision: the agent never appears in the sidebar.
  workspaceId: string | undefined;
  /** Model router bound to the new chat; null/undefined means no fallback. */
  modelRouterId?: string | null;
  owner?: AgentOwner;
  migratedFrom?: StoredAgentRecord["migratedFrom"];
  migratedTo?: StoredAgentRecord["migratedTo"];
  /**
   * Recreating an existing agent from its stored config must keep the timeline
   * already primed for it (ported conversations have no provider history to
   * re-stream). Brand-new agents leave this unset so stale state is discarded.
   */
  preserveTimeline?: boolean;
  /** Rows written when the agent was ported; seeds the timeline after a reload. */
  portedTimeline?: AgentTimelineRow[];
  /** Daemon-level goal restored with a recreated agent. */
  goal?: AgentGoal;
  /** Silence budget from the automation that created this agent. */
  idleTimeoutMs?: number;
  /** Skip the Paseo tool catalog, project instructions, and workflow prompt. */
  paseoTools?: "none";
  /** Ask the provider session to start without native tools. */
  sideQuestion?: boolean;
  /** Background agents stay out of discovery, tabs, tracks and attention. Fixed at creation. */
  background?: boolean;
  /** False suppresses user attention and push notifications. Fixed at creation. */
  notifyUser?: boolean;
}

export interface GoalTurnPlan {
  prompt: AgentPromptInput;
  /** Shown in the timeline in place of the provider-facing prompt. */
  submittedPromptText: string;
}

export interface AgentManagerOptions {
  pluginLifecycle?: PluginLifecycle;
  /** An internal workspace makes every agent created inside it internal. */
  clients?: ProviderClientMap;
  providerDefinitions?: ProviderEnabledMap;
  idFactory?: () => string;
  registry?: AgentStorage;
  onAgentAttention?: AgentAttentionCallback;
  onWorkspaceStateMayHaveChanged?: (params: { cwd: string }) => void;
  timelineStore?: InMemoryAgentTimelineStore;
  durableTimelineStore?: AgentTimelineStore;
  terminalManager?: TerminalManager | null;
  mcpBaseUrl?: string;
  mcpAuthToken?: string;
  /** Home directory for debug logs and other daemon artifacts. */
  paseoHome?: string;
  /** Opens the Explorer sidebar after an ACP Create Plan is copied into `$PASEO_HOME/plans`. */
  onPlanUpdate?: (input: {
    workspaceId: string;
    path: string;
    title: string;
    agentId: string;
  }) => void;
  sessionHooks?: SessionHookService;
  pluginAgentTools?: PluginAgentToolsRuntime;
  paseoToolsEnabled?: boolean;
  paseoToolCatalogFactory?: PaseoToolCatalogFactory;
  resolvePaseoToolPolicy?: (provider: AgentProvider) => ProviderPaseoToolsPolicy | undefined;
  appendSystemPrompt?: string;
  /** Supplies the auto-updating Maestro skill prompt and ledger paths. */
  maestroSkill?: MaestroSkillService;
  /** Resolves project-level instructions applied to new chats created in a cwd. */
  resolveProjectInstructions?: (cwd: string) => Promise<string>;
  agentStreamCoalesceWindowMs?: number;
  rescueTimeouts?: AgentManagerRescueTimeouts;
  beforeSteerUnavailableFallback?: (input: {
    agentId: string;
    expectedTurnId: string;
  }) => Promise<void>;
  /** Rewrites `/goal` text into a verifiable objective; null keeps the raw text. */
  rewriteGoalObjective?: (input: {
    objective: string;
    cwd: string;
    manager: AgentManager;
    signal: AbortSignal;
  }) => Promise<string | null>;
  logger: Logger;
}

export type ActiveTurnSteerDispatchResult =
  | { status: "inactive" | "steered" }
  | { status: "replaced"; iterator: AsyncGenerator<AgentStreamEvent> };

function stripSteerOptions(options?: AgentSteerOptions): AgentRunOptions | undefined {
  if (!options) return undefined;
  const { clearPendingPermissions: _, ...runOptions } = options;
  return runOptions;
}

export interface WaitForAgentOptions {
  signal?: AbortSignal;
  waitForActive?: boolean;
}

export interface WaitForAgentResult {
  status: AgentLifecycleStatus;
  permission: AgentPermissionRequest | null;
  lastMessage: string | null;
}

export interface WaitForAgentStartOptions {
  signal?: AbortSignal;
}

export type AttentionState =
  | { requiresAttention: false }
  | {
      requiresAttention: true;
      attentionReason:
        | "finished"
        | "error"
        | "permission"
        | "question"
        | "goal-paused"
        | "goal-complete";
      attentionTimestamp: Date;
    };

/** Private helpers, background agents and silent agents report to their creator, never to the user. */
function raisesAttention(
  agent: Pick<ManagedAgent, "internal" | "background" | "notifyUser">,
): boolean {
  return !agent.internal && !agent.background && agent.notifyUser !== false;
}

/** The attention a read agent gets back when marked unread; null while it is still working. */
function unreadAttentionReason(status: AgentLifecycleStatus): "finished" | "error" | null {
  if (status === "idle" || status === "closed") return "finished";
  if (status === "error") return "error";
  return null;
}

function resolveInitialAttention(input: AttentionState | undefined): AttentionState {
  if (input == null || !input.requiresAttention) {
    return { requiresAttention: false };
  }
  return {
    requiresAttention: true,
    attentionReason: input.attentionReason,
    attentionTimestamp: new Date(input.attentionTimestamp),
  };
}

interface StreamEventFlags {
  shouldDispatchEvent: boolean;
  shouldNotifyWaiters: boolean;
}

interface PendingCallerQuestion {
  agentId: string;
  settle: (response: AgentPermissionResponse) => void;
}

type ActiveTurnTerminalDisposition = "closed_current" | "stale" | "untracked";

interface HandleStreamEventOptions {
  fromHistory?: boolean;
}

interface ManagedAgentBase {
  id: string;
  provider: AgentProvider;
  cwd: string;
  /**
   * Workspace this agent belongs to, stamped at creation. Independent of cwd:
   * cwd answers "where does it run", workspaceId answers "which workspace owns it".
   * Null/undefined for legacy agents created before ownership stamping.
   */
  workspaceId?: string;
  /**
   * Model router bound to this chat, or null/undefined when it runs on its
   * provider/model only. Only bound chats fall back to another router target.
   */
  modelRouterId?: string | null;
  owner?: AgentOwner;
  capabilities: AgentCapabilityFlags;
  config: AgentSessionConfig;
  /** Explicit launch overrides, before per-opening hooks and daemon-owned variables. */
  launchEnv?: Record<string, string>;
  runtimeInfo?: AgentRuntimeInfo;
  createdAt: Date;
  updatedAt: Date;
  availableModes: AgentMode[];
  controls?: AgentOptionControl[];
  /** `config.json` defaults deep-merged with `config.providerOptions`; refreshed on every state emit. */
  effectiveOptions?: ProviderOptions;
  currentModeId: string | null;
  pendingPermissions: Map<string, AgentPermissionRequest>;
  bufferedPermissionResolutions: Map<
    string,
    Extract<AgentStreamEvent, { type: "permission_resolved" }>
  >;
  inFlightPermissionResponses: Set<string>;
  pendingReplacement: boolean;
  persistence: AgentPersistenceHandle | null;
  historyPrimed: boolean;
  /** Last time provider history was read to reconcile the durable timeline. */
  lastProviderSyncAt?: number;
  /** Last stream event the provider delivered, used to detect a silent stream. */
  lastProviderEventAt?: number;
  lastUserMessageAt: Date | null;
  activeTurnId: string | null;
  activeTurnStartedAt: Date | null;
  lastUsage?: AgentUsage;
  lastError?: string;
  attention: AttentionState;
  foregroundTurnWaiters: Set<ForegroundTurnWaiter>;
  finalizedForegroundTurnIds: Set<string>;
  unsubscribeSession: (() => void) | null;
  /**
   * Internal agents are hidden from listings and don't trigger notifications.
   */
  internal?: boolean;
  /**
   * Background agents are durable but hidden from default discovery and never raise attention.
   * Fixed at creation.
   */
  background?: boolean;
  /**
   * False keeps this agent out of user attention and push notifications. Agent-to-agent
   * finish notifications still work. Fixed at creation.
   */
  notifyUser?: boolean;
  /**
   * User-defined labels for categorizing agents (e.g., { surface: "workspace" }).
   */
  labels: Record<string, string>;
  /** Porting links carried from the stored record so live payloads keep them. */
  migratedFrom?: StoredAgentRecord["migratedFrom"];
  migratedTo?: StoredAgentRecord["migratedTo"];
  /** Ported timeline rows, kept so snapshot persists don't drop them. */
  portedTimeline?: AgentTimelineRow[];
  /**
   * True while this in-memory agent came from a ported record whose provider
   * session has never started: the conversation's images still owe the provider
   * a turn. Derived at registration (a resume from an existing handle never
   * sets it) and consumed by the first dispatch, so the images are delivered
   * exactly once per fresh provider session.
   */
  pendingPortedImages?: boolean;
  /** Daemon-level goal shared by every provider (`/goal`). */
  goal?: AgentGoal;
  /**
   * Silence budget from the automation `idle_timeout`. Set when the automation
   * creates the agent. Turns read it from here, not from the prompt.
   */
  idleTimeoutMs?: number;
  /** Plugin-owned data. Paseo persists and forwards it and never reads a key. */
  metadata: AgentMetadata;
}

type ManagedAgentWithSession = ManagedAgentBase & {
  session: AgentSession;
};

type ManagedAgentInitializing = ManagedAgentWithSession & {
  lifecycle: "initializing";
  activeForegroundTurnId: null;
};

type ManagedAgentIdle = ManagedAgentWithSession & {
  lifecycle: "idle";
  activeForegroundTurnId: null;
};

type ManagedAgentRunning = ManagedAgentWithSession & {
  lifecycle: "running";
  activeForegroundTurnId: string | null;
};

type ManagedAgentError = ManagedAgentWithSession & {
  lifecycle: "error";
  activeForegroundTurnId: null;
  lastError: string;
};

type ManagedAgentClosed = ManagedAgentBase & {
  lifecycle: "closed";
  session: null;
  activeForegroundTurnId: null;
};

export type ManagedAgent =
  | ManagedAgentInitializing
  | ManagedAgentIdle
  | ManagedAgentRunning
  | ManagedAgentError
  | ManagedAgentClosed;

export interface AgentMetricsSnapshot {
  total: number;
  subscriptionCount: number;
  byLifecycle: Record<string, number>;
  withActiveForegroundTurn: number;
  timelineStats: {
    totalItems: number;
    maxItemsPerAgent: number;
  };
}

type ActiveManagedAgent =
  | ManagedAgentInitializing
  | ManagedAgentIdle
  | ManagedAgentRunning
  | ManagedAgentError;

type LiveManagedAgent = ActiveManagedAgent;
type AgentLabelPatch = Record<string, string | null>;
type AgentMetadata = Record<string, JsonValue>;

function attachManagedTurnIdentity(
  agent: ActiveManagedAgent,
  event: AgentStreamEvent,
  fromHistory: boolean,
): { event: AgentStreamEvent; turnId: string | undefined } {
  const existingTurnId = getAgentStreamEventTurnId(event);
  if (fromHistory || existingTurnId !== undefined) {
    return { event, turnId: existingTurnId };
  }
  switch (event.type) {
    case "turn_started": {
      const turnId =
        agent.activeForegroundTurnId ?? agent.activeTurnId ?? `autonomous-${randomUUID()}`;
      return { event: { ...event, turnId }, turnId };
    }
    case "turn_completed":
    case "turn_failed":
    case "turn_canceled": {
      const turnId = agent.activeForegroundTurnId ?? agent.activeTurnId ?? undefined;
      return turnId ? { event: { ...event, turnId }, turnId } : { event, turnId };
    }
    case "timeline": {
      // A notice with no open run is a display turn of its own.
      const turnId =
        agent.activeForegroundTurnId ??
        agent.activeTurnId ??
        (event.item.type === "notification" ? randomUUID() : undefined);
      return turnId ? { event: { ...event, turnId }, turnId } : { event, turnId };
    }
    default:
      return { event, turnId: undefined };
  }
}

function limitAgentStreamEventContent(event: AgentStreamEvent): AgentStreamEvent {
  if (event.type !== "timeline") return event;
  return {
    ...event,
    item: limitAgentTimelineItemContent(stripInjectedFromTimelineItem(event.item)),
  };
}

/** Rows stored before the strip existed, or seeded from a port, still carry the wrappers. */
function stripInjectedFromTimelineItem(item: AgentTimelineItem): AgentTimelineItem {
  return item.type === "user_message"
    ? { ...item, text: stripInjectedPromptContext(item.text) }
    : item;
}

function stripInjectedFromTimelineRow<Row extends AgentTimelineRow>(row: Row): Row {
  return { ...row, item: stripInjectedFromTimelineItem(row.item) };
}

interface WriteLabelsResult {
  record: StoredAgentRecord | null;
  live: boolean;
}

interface AgentMetadataPatch {
  title?: string;
  labels?: AgentLabelPatch;
  metadata?: Record<string, JsonValue | null>;
}

const SYSTEM_ERROR_PREFIX = "[System Error]";

/** Provider item types that exist in both the history replay and the durable rows. */
type ReconcilableProviderItem = Extract<
  AgentTimelineItem,
  { type: "user_message" | "assistant_message" | "reasoning" | "tool_call" }
>;

function isReconcilableProviderItem(item: AgentTimelineItem): item is ReconcilableProviderItem {
  return (
    item.type === "user_message" ||
    item.type === "assistant_message" ||
    item.type === "reasoning" ||
    item.type === "tool_call"
  );
}

/** Rows the provider never produces, so the merge must never match or drop them. */
function isPassthroughTimelineItem(item: AgentTimelineItem): boolean {
  if (!isReconcilableProviderItem(item)) return true;
  return item.type === "assistant_message" && item.text.startsWith(SYSTEM_ERROR_PREFIX);
}

function isAgentOutputItem(item: AgentTimelineItem): boolean {
  return (
    item.type === "assistant_message" || item.type === "reasoning" || item.type === "tool_call"
  );
}

type ProviderItemMatch = "next" | "same-row" | "none";

interface TextualTimelineItem {
  text: string;
  messageId?: string;
}

function matchTextualTimelineItem(
  rowItem: TextualTimelineItem,
  item: TextualTimelineItem,
): ProviderItemMatch {
  if (rowItem.messageId && item.messageId && rowItem.messageId !== item.messageId) {
    return "none";
  }
  if (rowItem.text === item.text) return "next";
  if (rowItem.text.length > 0 && rowItem.text.startsWith(item.text)) return "same-row";
  if (item.text.length > 0 && item.text.startsWith(rowItem.text)) return "same-row";
  return "none";
}

function matchUserMessageRow(
  row: AgentTimelineRow,
  item: Extract<AgentTimelineItem, { type: "user_message" }>,
): ProviderItemMatch {
  // Submitted prompts keep the provider id separately from the client id.
  if (row.providerMessageId && item.messageId) {
    return row.providerMessageId === item.messageId ? "next" : "none";
  }
  const rowItem = row.item;
  if (rowItem.type !== "user_message") return "none";
  // Legacy rows and prompts the provider never acknowledged have no shared id.
  return rowItem.text === item.text ? "next" : "none";
}

/**
 * Compares a durable row with a provider item.
 *
 * - `next`: they are the same entry, move past the row.
 * - `same-row`: the provider item is one part of a row the projection already
 *   merged (several text parts share a message id), keep the row in play.
 */
function matchProviderTimelineRow(
  row: AgentTimelineRow,
  entry: ProviderTimelineEntry,
): ProviderItemMatch {
  const rowItem = row.item;
  const item = entry.item;
  if (item.type === "user_message") return matchUserMessageRow(row, item);
  if (item.type === "assistant_message") {
    return rowItem.type === "assistant_message" ? matchTextualTimelineItem(rowItem, item) : "none";
  }
  if (item.type === "reasoning") {
    return rowItem.type === "reasoning" ? matchTextualTimelineItem(rowItem, item) : "none";
  }
  if (item.type === "tool_call") {
    return rowItem.type === "tool_call" && rowItem.callId === item.callId ? "next" : "none";
  }
  return "none";
}

/**
 * The rows the current provider session can report. A port starts a new session, so the rows
 * before the porting marker are not in its history, and matching from the first row made every
 * ported chat diverge.
 */
function rowsSinceLastPort(rows: readonly AgentTimelineRow[]): readonly AgentTimelineRow[] {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const item = rows[index]?.item;
    if (item?.type === "porting" && item.status === "completed") return rows.slice(index + 1);
  }
  return rows;
}

interface TimelineReconciliationPlan {
  appended: ProviderTimelineEntry[];
  diverged: boolean;
  matched: number;
}

/**
 * Walks durable rows and provider items in order and returns the trailing
 * provider items the timeline is missing.
 *
 * Ordering is the identity: the same text sent twice stays two messages, and a
 * provider history that no longer lines up with the durable rows is reported as
 * divergence instead of being appended on top.
 */
function planTimelineReconciliation(
  rows: readonly AgentTimelineRow[],
  providerEntries: readonly ProviderTimelineEntry[],
): TimelineReconciliationPlan {
  const appended: ProviderTimelineEntry[] = [];
  let cursor = 0;
  let matched = 0;
  let diverged = false;
  let beyondTail = false;

  for (const entry of providerEntries) {
    if (beyondTail) {
      appended.push(entry);
      continue;
    }

    let resolved = false;
    while (cursor < rows.length) {
      const row = rows[cursor];
      if (!row) break;
      if (isPassthroughTimelineItem(row.item)) {
        cursor += 1;
        continue;
      }

      const match = matchProviderTimelineRow(row, entry);
      if (match === "next") {
        cursor += 1;
        resolved = true;
        break;
      }
      if (match === "same-row") {
        resolved = true;
        break;
      }

      // The durable row for this item may sit one provider-derived row deeper
      // (a row the provider no longer reports). That is divergence, not a gap.
      let ahead = -1;
      for (let next = cursor + 1; next < rows.length; next += 1) {
        const candidate = rows[next];
        if (!candidate) break;
        if (isPassthroughTimelineItem(candidate.item)) continue;
        if (matchProviderTimelineRow(candidate, entry) !== "none") ahead = next;
        break;
      }
      if (ahead >= 0) {
        diverged = true;
        cursor = ahead + 1;
        resolved = true;
      }
      break;
    }

    if (resolved) {
      matched += 1;
      continue;
    }
    if (cursor >= rows.length) {
      beyondTail = true;
      appended.push(entry);
      continue;
    }
    diverged = true;
  }

  return {
    appended: diverged ? [] : appended,
    diverged,
    matched,
  };
}

function normalizePersistenceForConfig(
  handle: AgentPersistenceHandle | null,
  config: AgentSessionConfig,
): AgentPersistenceHandle | null {
  if (!handle) {
    return null;
  }
  const {
    mcpServers: _launchMcpServers,
    pluginAppendSystemPrompt: _pluginAppendSystemPrompt,
    daemonAppendSystemPrompt: _daemonAppendSystemPrompt,
    ...metadata
  } = handle.metadata ?? {};
  return {
    ...handle,
    metadata: {
      ...metadata,
      cwd: config.cwd,
      ...(config.mcpServers ? { mcpServers: config.mcpServers } : {}),
    },
  };
}

interface SubscriptionRecord {
  callback: AgentSubscriber;
  agentId: string | null;
  includeInternal: boolean;
}

interface SteerEventBarrier {
  events: AgentStreamEvent[];
}

const BUSY_STATUSES: Set<AgentLifecycleStatus> = new Set(["initializing", "running"]);
const AgentIdSchema = z.guid();

const MAESTRO_LEDGER_PLACEHOLDER_KEYS = new Set(["chatId", "createdAt", "phase", "workers"]);

function isGoalContinuationBusy(error: unknown): boolean {
  return (
    error instanceof AgentTurnBusyError ||
    (error instanceof Error && error.message.includes("already has an active run"))
  );
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The run.json the daemon writes when a Maestro chat starts, before Maestro updates it. */
function isDaemonMaestroLedgerPlaceholder(run: string): boolean {
  try {
    const parsed: unknown = JSON.parse(run);
    if (!isJsonRecord(parsed)) return false;
    if (parsed.phase !== "intake" || !Array.isArray(parsed.workers) || parsed.workers.length > 0) {
      return false;
    }
    return Object.keys(parsed).every((key) => MAESTRO_LEDGER_PLACEHOLDER_KEYS.has(key));
  } catch {
    return false;
  }
}

function isAgentBusy(status: AgentLifecycleStatus): boolean {
  return BUSY_STATUSES.has(status);
}

function isTurnTerminalEvent(event: AgentStreamEvent): boolean {
  return (
    event.type === "turn_completed" ||
    event.type === "turn_failed" ||
    event.type === "turn_canceled"
  );
}

function abortMessage(reason: unknown, fallbackMessage: string): string {
  if (typeof reason === "string") return reason;
  if (reason instanceof Error) return reason.message;
  return fallbackMessage;
}

function createAbortError(signal: AbortSignal | undefined, fallbackMessage: string): Error {
  const message = abortMessage(signal?.reason, fallbackMessage);
  return Object.assign(new Error(message), { name: "AbortError" });
}

/** The user labels and plugin metadata an agent carries; both default to empty. */
function agentEntityData(source?: { labels?: Record<string, string>; metadata?: AgentMetadata }) {
  return { labels: source?.labels ?? {}, metadata: source?.metadata ?? {} };
}

// PASEO_WORKSPACE_ID lets an agent rename or archive its own workspace; several workspaces can
// share one cwd, so the agent can't work it out from PASEO_AGENT_CWD.
function agentIdentityEnv({
  agentId,
  cwd,
  opening,
}: {
  agentId: string;
  cwd: string;
  opening: { workspaceId?: string | null } | undefined;
}): Record<string, string> {
  const workspaceId = opening?.workspaceId;
  return {
    PASEO_AGENT_ID: agentId,
    PASEO_AGENT_CWD: cwd,
    ...(workspaceId ? { PASEO_WORKSPACE_ID: workspaceId } : {}),
  };
}

// Launch env and the registered agent must agree, or the next snapshot erases the stored workspace.
function resolveResumeWorkspaceId({
  options,
  record,
}: {
  options: { workspaceId?: string } | undefined;
  record: Pick<StoredAgentRecord, "workspaceId"> | null;
}): string | undefined {
  return options?.workspaceId ?? record?.workspaceId;
}

function validateAgentId(agentId: string, source: string): string {
  const result = AgentIdSchema.safeParse(agentId);
  if (!result.success) {
    throw new Error(`${source}: agentId must be a UUID`);
  }
  return result.data;
}

function buildExplicitTimelineSeedForRegister(
  now: Date,
  options:
    | {
        timeline?: AgentTimelineItem[];
        timelineRows?: AgentTimelineRow[];
        timelineNextSeq?: number;
        createdAt?: Date;
        updatedAt?: Date;
      }
    | undefined,
): SeedAgentTimelineOptions | null {
  const hasTimeline = Boolean(options?.timeline?.length);
  const hasTimelineRows = Boolean(options?.timelineRows?.length);
  const hasTimelineNextSeq = options?.timelineNextSeq !== undefined;
  if (!hasTimeline && !hasTimelineRows && !hasTimelineNextSeq) {
    return null;
  }
  return {
    items: options?.timeline,
    rows: options?.timelineRows,
    nextSeq: options?.timelineNextSeq,
    timestamp: (options?.updatedAt ?? options?.createdAt ?? now).toISOString(),
  };
}

function buildPortedAgentState(options?: {
  migratedFrom?: StoredAgentRecord["migratedFrom"];
  migratedTo?: StoredAgentRecord["migratedTo"];
  portedTimeline?: AgentTimelineRow[];
  goal?: AgentGoal;
  pendingPortedImages?: boolean;
}): Pick<
  ManagedAgentBase,
  "migratedFrom" | "migratedTo" | "portedTimeline" | "goal" | "pendingPortedImages"
> {
  return {
    ...(options?.migratedFrom ? { migratedFrom: options.migratedFrom } : {}),
    ...(options?.migratedTo ? { migratedTo: options.migratedTo } : {}),
    ...(options?.portedTimeline ? { portedTimeline: options.portedTimeline } : {}),
    ...(options?.goal ? { goal: options.goal } : {}),
    ...(options?.pendingPortedImages ? { pendingPortedImages: true } : {}),
  };
}

function resolveRegistrationTimelineSeed(input: {
  now: Date;
  explicit: SeedAgentTimelineOptions | null;
  durable: SeedAgentTimelineOptions | null;
  portedTimeline: readonly AgentTimelineRow[] | undefined;
  timelineAlreadyPrimed: boolean;
}): {
  seed: SeedAgentTimelineOptions | null;
  hasRows: boolean;
  portedRows: readonly AgentTimelineRow[] | null;
} {
  const portedRows =
    !input.explicit && !input.timelineAlreadyPrimed && input.portedTimeline?.length
      ? input.portedTimeline
      : null;
  const portedSeed = portedRows
    ? {
        rows: portedRows,
        nextSeq: (portedRows.at(-1)?.seq ?? 0) + 1,
        timestamp: input.now.toISOString(),
      }
    : null;
  return {
    seed: input.explicit ?? input.durable ?? portedSeed,
    // Ported rows come from the previous provider. The target session's own turns are still
    // in its history, so a chat seeded with only the ported rows must hydrate after them.
    hasRows:
      input.timelineAlreadyPrimed || (input.durable != null && (input.durable.nextSeq ?? 1) > 1),
    portedRows,
  };
}

function buildImportedTimelineRows(entries: readonly ImportedTimelineEntry[]): AgentTimelineRow[] {
  const rows: AgentTimelineRow[] = [];
  for (const entry of entries) {
    for (const item of projectAgentMessages(entry.item)) {
      rows.push({
        seq: rows.length + 1,
        timestamp: entry.timestamp ?? new Date().toISOString(),
        item: limitAgentTimelineItemContent(item),
      });
    }
  }
  return rows;
}

function resolveImportedAgentTitle(
  config: AgentSessionConfig,
  timelineRows: readonly AgentTimelineRow[],
): string | null {
  const initialPrompt = getFirstUserMessageTextFromRows(timelineRows);
  if (!initialPrompt) {
    return null;
  }
  const { explicitTitle, provisionalTitle } = resolveCreateAgentTitles({
    configTitle: config.title,
    initialPrompt,
  });
  return explicitTitle ?? provisionalTitle ?? null;
}

function getFirstUserMessageTextFromRows(rows: readonly AgentTimelineRow[]): string | null {
  for (const row of rows) {
    const item = row.item;
    if (item.type !== "user_message") {
      continue;
    }
    const text = item.text.trim();
    if (text) {
      return text;
    }
  }
  return null;
}

function shouldDetachFromArchivedParent(
  parent: Pick<StoredAgentRecord, "workspaceId">,
  child: StoredAgentRecord,
): boolean {
  const isCrossWorkspace =
    parent.workspaceId !== undefined &&
    child.workspaceId !== undefined &&
    parent.workspaceId !== child.workspaceId;
  return isCrossWorkspace || hasOpenAgentTab(child.labels);
}

function detachedAgentLabelPatch(labels: Record<string, string>): AgentLabelPatch {
  const patch: AgentLabelPatch = { [PARENT_AGENT_ID_LABEL]: null };
  for (const label of Object.keys(labels)) {
    if (isOpenAgentTabLabel(label)) {
      patch[label] = null;
    }
  }
  return patch;
}

/**
 * How long an archived internal agent stays readable by id. Storage plays this
 * role for public agents; internal agents never reach it, and a one-shot helper
 * can finish and auto-archive before its creator's `waitForFinish` arrives.
 */
const RETIRED_INTERNAL_AGENT_TTL_MS = 10 * 60 * 1000;
const RETIRED_INTERNAL_AGENT_LIMIT = 500;
/** Long enough for the turn-failure state to reach clients before the retry starts. */
const CRASH_RECOVERY_DELAY_MS = 1_200;
/** Skill names change on install, not per turn; a stale list costs at most one turn. */
const SKILL_NAMES_TTL_MS = 30_000;

export interface RetiredInternalAgent {
  record: ArchivedStoredAgentRecord;
  lastMessage: string | null;
}

export class AgentManager {
  private readonly pluginLifecycle: PluginLifecycle | undefined;
  private readonly retiredInternalAgents = new Map<
    string,
    RetiredInternalAgent & { expiresAt: number }
  >();
  private readonly clients = new Map<AgentProvider, AgentClient>();
  private readonly providerEnabled = new Map<AgentProvider, boolean>();
  private readonly providerDefinitions = new Map<AgentProvider, ProviderEnabledFlag>();
  private readonly agents = new Map<string, LiveManagedAgent>();
  private readonly timelineStore: InMemoryAgentTimelineStore;
  private readonly providerSubagents = new ProviderSubagentStore();
  /** Parents whose task workers are being written, so a list during that write cannot seed twice. */
  private readonly materializingTaskWorkers = new Set<string>();
  private readonly backgroundWork = new AgentBackgroundWorkStore();
  private readonly agentsAwaitingInitialSnapshotPersist = new Set<string>();
  private readonly sessionEventTails = new Map<string, Promise<void>>();
  private readonly steerEventBarriers = new Map<string, SteerEventBarrier>();
  private readonly foregroundMutationTails = new Map<string, Promise<void>>();
  private readonly replacementMutationTails = new Map<string, Promise<void>>();
  private readonly runs = new AgentRunState();
  private readonly subscribers = new Set<SubscriptionRecord>();
  private readonly idFactory: () => string;
  private readonly registry?: AgentStorage;
  private readonly durableTimelineStore?: AgentTimelineStore;
  private readonly previousStatuses = new Map<string, AgentLifecycleStatus>();
  /** Daemon-off `/goal` auto-continuation state, keyed by agent id. */
  private readonly goalContinuationTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly goalAutoContinueCounts = new Map<string, number>();
  private readonly goalContinuationInFlight = new Set<string>();
  /**
   * Bumped when a continuation is cancelled. A timer that already fired must not
   * start or re-arm after the user interrupts, pauses, or clears the goal.
   */
  private readonly goalContinuationEpoch = new Map<string, number>();
  /** Bounded daemon retries for provider crashes, keyed by agent id and error. */
  private readonly crashRecoveryAttempts = new Map<string, number>();
  private readonly crashRecoveryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /**
   * Set right before a goal turn goes idle: the continuation is about to start,
   * so the idle edge must not emit a "finished" notification for that turn.
   */
  private readonly suppressFinishedAttention = new Set<string>();
  private readonly backgroundTasks = new Set<Promise<void>>();
  private readonly agentRegistrationTasks = new Set<Promise<void>>();
  private readonly inFlightAgentCloses = new Map<string, Promise<void>>();
  private readonly portedTimelineRepairs = new Set<string>();
  private readonly historySessions = new WeakSet<AgentSession>();
  private readonly reloadedSessionCloses = new WeakMap<AgentSession, Promise<void>>();
  private readonly runtimeCleanupIdentities = new WeakMap<
    AgentSession,
    { readonly openedAt: number }
  >();
  // Loading a runtime is activity even when the stored timestamps are old: a chat
  // resumed after a restart must not be reaped on the next idle sweep.
  private readonly runtimeLoadedAt = new WeakMap<AgentSession, number>();
  private readonly collectingRuntimes = new Set<string>();
  private readonly lifecycleMutationTails = new Map<string, Promise<void>>();
  private readonly pendingCancellations = new Map<string, Promise<unknown>>();
  private readonly agentStreamCoalescer: AgentStreamCoalescer;
  private mcpBaseUrl: string | null;
  private sharedMcpServers: Record<string, McpServerConfig> | null = null;
  private readonly mcpAuthToken: string | null;
  private mcpBridgeManager: McpBridgeManager | null = null;
  private debugIngestBaseUrl: string | null = null;
  private readonly paseoHome: string | undefined;
  private readonly sessionHooks: SessionHookService | undefined;
  private sessionOpenGeneration = 0;
  private readonly sessionOpenGenerations = new Map<string, number>();
  private readonly attachedPluginTools = new Map<string, AttachedAgentTool[]>();
  private readonly pluginAgentTools: PluginAgentToolsRuntime | undefined;
  private paseoToolsEnabled = true;
  private paseoToolCatalogFactory: PaseoToolCatalogFactory | null = null;
  private readonly paseoToolPolicies = new Map<string, ProviderPaseoToolsPolicy | undefined>();
  /**
   * The tool-list ceiling each remote model enforces, learned from a rejected
   * turn. Keyed `provider::model`. A model that rejects the list once keeps
   * rejecting it, so the next request must be smaller instead of failing again.
   */
  private readonly toolSurfaceLimits = new Map<string, number>();
  private readonly pendingCallerQuestions = new Map<string, PendingCallerQuestion>();
  private readonly resolvePaseoToolPolicy: (
    provider: AgentProvider,
  ) => ProviderPaseoToolsPolicy | undefined;
  private appendSystemPrompt: string;
  private readonly maestroSkill?: MaestroSkillService;
  private readonly resolveProjectInstructions?: (cwd: string) => Promise<string>;
  private onAgentAttention?: AgentAttentionCallback;
  private onPlanUpdate?: AgentManagerOptions["onPlanUpdate"];
  private onAgentArchived?: AgentArchivedCallback;
  private observedSessionTitleHandler:
    | ((input: { agentId: string; title: string }) => void)
    | null = null;
  private onWorkspaceStateMayHaveChanged?: (params: { cwd: string }) => void;
  private logger: Logger;
  private readonly rescueTimeouts: Required<AgentManagerRescueTimeouts>;
  private readonly beforeSteerUnavailableFallback?: AgentManagerOptions["beforeSteerUnavailableFallback"];
  private readonly rewriteGoalObjective?: AgentManagerOptions["rewriteGoalObjective"];
  private acceptingAgentRegistrations = true;
  /** One notice for the next user message after a workflow change. */
  private readonly pendingWorkflowHandoff = new Map<string, string>();
  /**
   * Rule files already placed on a Cursor ACP prompt. Cursor stores each
   * session/prompt as a user message and replays it, so a later turn only
   * adds rules that were not sent yet.
   */
  private readonly cursorRulesDelivered = new Map<string, Set<string>>();
  /**
   * Chat/agent mode flipped while a turn was running. The provider session still holds the
   * previous system prompt, so the reload waits until the next prompt is dispatched.
   */
  private readonly pendingChatModeReload = new Map<string, MaestroChatMode>();
  /**
   * Installed skill names per live provider session. Keyed by session object so a
   * reload naturally misses instead of serving names from a retired runtime.
   */
  private readonly draftCommandsCache = new Map<string, DraftCommandsCacheEntry>();
  private readonly draftCommandsInFlight = new Map<string, Promise<AgentSlashCommand[]>>();
  private readonly skillNamesBySession = new WeakMap<
    AgentSession,
    { names: string[]; readAt: number }
  >();

  constructor(options: AgentManagerOptions) {
    this.pluginLifecycle = options.pluginLifecycle;
    this.pluginAgentTools = options.pluginAgentTools;
    this.timelineStore = options.timelineStore ?? new InMemoryAgentTimelineStore();
    this.idFactory = options.idFactory ?? (() => randomUUID());
    this.registry = options?.registry;
    this.durableTimelineStore = options?.durableTimelineStore;
    this.onAgentAttention = options?.onAgentAttention;
    this.onPlanUpdate = options.onPlanUpdate;
    this.onWorkspaceStateMayHaveChanged = options?.onWorkspaceStateMayHaveChanged;
    this.mcpBaseUrl = options?.mcpBaseUrl ?? null;
    this.mcpAuthToken = options?.mcpAuthToken ?? null;
    this.paseoHome = options.paseoHome;
    this.sessionHooks = options.sessionHooks;
    this.maestroSkill = options.maestroSkill;
    this.configurePaseoTools(options);
    this.resolvePaseoToolPolicy = options.resolvePaseoToolPolicy ?? (() => undefined);
    this.appendSystemPrompt = options.appendSystemPrompt ?? "";
    this.resolveProjectInstructions = options.resolveProjectInstructions;
    this.logger = options.logger.child({ module: "agent", component: "agent-manager" });
    this.rescueTimeouts = {
      reloadSessionCloseMs:
        options.rescueTimeouts?.reloadSessionCloseMs ?? RELOAD_SESSION_CLOSE_TIMEOUT_MS,
      interruptSessionMs:
        options.rescueTimeouts?.interruptSessionMs ?? INTERRUPT_SESSION_TIMEOUT_MS,
    };
    this.beforeSteerUnavailableFallback = options.beforeSteerUnavailableFallback;
    this.rewriteGoalObjective = options.rewriteGoalObjective;
    this.agentStreamCoalescer = new AgentStreamCoalescer({
      windowMs: options.agentStreamCoalesceWindowMs ?? AGENT_STREAM_COALESCE_DEFAULT_WINDOW_MS,
      timers: { setTimeout, clearTimeout },
      onFlush: ({ agentId, item, provider, turnId }) => {
        const event = this.recordAndDispatchTimelineItem(agentId, item, provider, turnId);
        this.notifyForegroundTurnWaiters(agentId, event);
      },
    });
    this.updateProviderRegistry({
      providerDefinitions: options.providerDefinitions ?? {},
      clients: options.clients ?? {},
    });
  }

  private configurePaseoTools(options: AgentManagerOptions): void {
    this.paseoToolsEnabled = options.paseoToolsEnabled ?? true;
    this.paseoToolCatalogFactory = options.paseoToolCatalogFactory ?? null;
  }

  registerClient(provider: AgentProvider, client: AgentClient): void {
    this.clients.set(provider, client);
  }

  updateProviderRegistry(input: {
    providerDefinitions: ProviderEnabledMap;
    clients: ProviderClientMap;
    retiredProviders?: readonly AgentProvider[];
  }): void {
    this.providerEnabled.clear();
    this.providerDefinitions.clear();
    for (const [provider, definition] of Object.entries(input.providerDefinitions)) {
      if (definition) {
        this.providerEnabled.set(provider, definition.enabled);
        this.providerDefinitions.set(provider, definition);
      }
    }

    this.clients.clear();
    for (const [provider, client] of Object.entries(input.clients)) {
      if (client) {
        this.clients.set(provider, client);
      }
    }

    for (const provider of input.retiredProviders ?? []) {
      for (const agent of this.agents.values()) {
        if (agent.provider !== provider) continue;
        void this.closeAgent(agent.id).catch((error) => {
          this.logger.warn(
            { err: error, agentId: agent.id, provider },
            "Failed to close agent after provider retirement",
          );
        });
      }
    }
  }

  getRegisteredProviderIds(): AgentProvider[] {
    return Array.from(this.clients.keys());
  }

  setAgentAttentionCallback(callback: AgentAttentionCallback): void {
    this.onAgentAttention = callback;
  }

  setPlanUpdateHandler(handler: NonNullable<AgentManagerOptions["onPlanUpdate"]>): void {
    this.onPlanUpdate = handler;
  }

  setAgentArchivedCallback(callback: AgentArchivedCallback): void {
    this.onAgentArchived = callback;
  }

  setMcpBaseUrl(url: string | null): void {
    this.mcpBaseUrl = url;
  }

  setSharedMcpServers(servers: Record<string, McpServerConfig> | null): void {
    this.sharedMcpServers = servers;
  }

  setMcpBridgeManager(manager: McpBridgeManager | null): void {
    this.mcpBridgeManager = manager;
  }

  setDebugIngestBaseUrl(url: string | null): void {
    this.debugIngestBaseUrl = url;
  }

  debugLogPathFor(agentId: string): string {
    const home = this.paseoHome ?? process.env.PASEO_HOME ?? "";
    return home ? `${home}/debug/${agentId}.log` : `debug/${agentId}.log`;
  }

  prepareForShutdown(): void {
    this.acceptingAgentRegistrations = false;
  }

  setPaseoToolsEnabled(enabled: boolean): void {
    this.paseoToolsEnabled = enabled;
  }

  setPaseoToolCatalogFactory(factory: PaseoToolCatalogFactory | null): void {
    this.paseoToolCatalogFactory = factory;
  }

  invalidatePluginSessions(): void {
    this.sessionOpenGeneration++;
  }

  async reloadStalePluginSession(agentId: string): Promise<void> {
    if (!this.needsPluginSessionReload(agentId)) return;
    await this.trackAgentRegistrationOperation(
      this.runLifecycleMutation(agentId, async () => {
        if (!this.needsPluginSessionReload(agentId)) return;
        await this.reloadAgentSessionInternal(agentId);
      }),
    );
  }

  private needsPluginSessionReload(agentId: string): boolean {
    const agent = this.getAgent(agentId);
    return (
      agent !== null &&
      agent.lifecycle !== "closed" &&
      this.sessionOpenGenerations.get(agentId) !== this.sessionOpenGeneration &&
      !this.hasInFlightRun(agentId)
    );
  }

  getPluginTools(agentId: string): readonly AttachedAgentTool[] {
    return (this.attachedPluginTools.get(agentId) ?? []).filter((tool) =>
      this.pluginAgentTools?.isToolPluginAvailable(tool.pluginId, tool.pluginInstanceId),
    );
  }

  async executePluginTool(
    tool: AttachedAgentTool,
    agentId: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<AgentToolResult> {
    const agent = this.getAgent(agentId);
    if (!agent || agent.lifecycle === "closed") throw new Error(`Agent is not live: ${agentId}`);
    if (!this.pluginAgentTools) throw new Error("Plugin tools are unavailable");
    const record = await this.registry?.get(agentId);
    return this.pluginAgentTools.callTool(
      tool.pluginId,
      tool.pluginInstanceId,
      describeHookAgent({ ...agent, title: record?.title ?? agent.config.title }),
      tool.name,
      input,
      signal,
    );
  }

  private detachPluginTools(agentId: string): void {
    this.attachedPluginTools.delete(agentId);
    this.sessionOpenGenerations.delete(agentId);
    this.pluginAgentTools?.detachTools(agentId);
  }

  getPaseoToolPolicy(agentId: string): ProviderPaseoToolsPolicy | undefined {
    return this.paseoToolPolicies.get(agentId);
  }

  /**
   * Capability token the daemon's own MCP clients must present to the Agent MCP
   * endpoint when a daemon password is configured. Read by the per-client
   * session to authenticate its own MCP connection. Stays in the daemon â€” never
   * sent to remote clients.
   */
  getMcpAuthToken(): string | null {
    return this.mcpAuthToken;
  }

  setAppendSystemPrompt(prompt: string | null | undefined): void {
    this.appendSystemPrompt = prompt ?? "";
  }

  public getMetricsSnapshot(): AgentMetricsSnapshot {
    const byLifecycle: Record<string, number> = {};
    let withActiveForegroundTurn = 0;
    let totalItems = 0;
    let maxItemsPerAgent = 0;

    for (const agent of this.agents.values()) {
      byLifecycle[agent.lifecycle] = (byLifecycle[agent.lifecycle] ?? 0) + 1;

      if (agent.activeForegroundTurnId !== null) {
        withActiveForegroundTurn++;
      }

      if (!this.timelineStore.has(agent.id)) {
        continue;
      }

      const len = this.timelineStore.getItems(agent.id).length;
      totalItems += len;
      if (len > maxItemsPerAgent) {
        maxItemsPerAgent = len;
      }
    }

    return {
      total: this.agents.size,
      subscriptionCount: this.subscribers.size,
      byLifecycle,
      withActiveForegroundTurn,
      timelineStats: {
        totalItems,
        maxItemsPerAgent,
      },
    };
  }

  private touchUpdatedAt(agent: ManagedAgent): Date {
    const nowMs = Date.now();
    const previousMs = agent.updatedAt.getTime();
    const nextMs = nowMs > previousMs ? nowMs : previousMs + 1;
    const next = new Date(nextMs);
    agent.updatedAt = next;
    return next;
  }

  private nextStoredUpdatedAt(record: StoredAgentRecord): string {
    const previousMs = Date.parse(record.updatedAt);
    const nowMs = Date.now();
    const nextMs = nowMs > previousMs ? nowMs : previousMs + 1;
    return new Date(nextMs).toISOString();
  }

  hasPendingPermissions(agentId: string): boolean {
    return (this.agents.get(agentId)?.pendingPermissions.size ?? 0) > 0;
  }

  hasInFlightRun(agentId: string): boolean {
    const agent = this.agents.get(agentId);
    if (!agent) {
      return false;
    }

    return (
      agent.lifecycle === "running" ||
      Boolean(agent.activeForegroundTurnId) ||
      this.runs.hasRun(agentId)
    );
  }

  subscribe(callback: AgentSubscriber, options?: SubscribeOptions): () => void {
    const targetAgentId =
      options?.agentId == null ? null : validateAgentId(options.agentId, "subscribe");
    const record: SubscriptionRecord = {
      callback,
      agentId: targetAgentId,
      includeInternal: options?.includeInternal === true,
    };
    this.subscribers.add(record);

    if (options?.replayState !== false) {
      if (record.agentId) {
        const agent = this.agents.get(record.agentId);
        if (agent) {
          callback({
            type: "agent_state",
            agent: { ...agent },
          });
        }
      } else {
        // Global subscribers skip internal agents unless they opted in.
        for (const agent of this.agents.values()) {
          if (agent.internal && !record.includeInternal) {
            continue;
          }
          callback({
            type: "agent_state",
            agent: { ...agent },
          });
        }
      }
    }

    return () => {
      this.subscribers.delete(record);
    };
  }

  subscriptionCount(): number {
    return this.subscribers.size;
  }

  listAgents(options?: { includeInternal?: boolean }): ManagedAgent[] {
    return Array.from(this.agents.values())
      .filter((agent) => options?.includeInternal === true || !agent.internal)
      .map((agent) => Object.assign({}, agent));
  }

  /** Archived internal agents still readable by id; see getRetiredInternalAgent. */
  listRetiredInternalAgents(): RetiredInternalAgent[] {
    const now = Date.now();
    const retired: RetiredInternalAgent[] = [];
    for (const [agentId, entry] of this.retiredInternalAgents) {
      if (entry.expiresAt <= now) {
        this.retiredInternalAgents.delete(agentId);
        continue;
      }
      retired.push({ record: entry.record, lastMessage: entry.lastMessage });
    }
    return retired;
  }

  async listImportableSessions(
    options?: ImportablePersistedAgentQueryOptions,
  ): Promise<ManagedImportableSessionsResult> {
    const providerEntries = Array.from(this.clients.entries()).filter(
      ([provider, client]) =>
        client.capabilities.supportsSessionListing &&
        !!client.listImportableSessions &&
        this.isProviderImportable(provider, options?.providerFilter),
    );
    const providerResults = await Promise.all(
      providerEntries.map(async ([provider, client]) => {
        try {
          const sessions = await withTimeout(
            client.listImportableSessions!({
              limit: options?.limit,
              query: options?.query,
              scanLimit: options?.scanLimit,
              cwd: options?.cwd,
            }),
            IMPORTABLE_SESSION_LIST_TIMEOUT_MS,
            `Timed out listing importable sessions for provider '${provider}' after ${IMPORTABLE_SESSION_LIST_TIMEOUT_MS}ms`,
          );
          return {
            sessions: sessions
              .filter((session) => matchesImportableSessionQuery(session, options?.query))
              .map((session) => Object.assign(session, { provider })),
            error: null,
          };
        } catch (error) {
          this.logger.warn(
            { err: error, provider },
            "Failed to list importable sessions for provider",
          );
          return {
            sessions: [],
            error: {
              provider,
              message: error instanceof Error ? error.message : String(error),
            },
          };
        }
      }),
    );
    const sessions = providerResults.flatMap((result) => result.sessions);

    const limit = options?.limit ?? 20;
    return {
      sessions: sessions
        .sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime())
        .slice(0, limit),
      providerErrors: providerResults.flatMap((result) => (result.error ? [result.error] : [])),
    };
  }

  private isProviderImportable(
    provider: AgentProvider,
    providerFilter: Set<string> | undefined,
  ): boolean {
    if (this.providerEnabled.get(provider) === false) {
      return false;
    }
    if (providerFilter && !providerFilter.has(provider)) {
      return false;
    }
    return true;
  }

  async listProviderAvailability(): Promise<ProviderAvailability[]> {
    return Promise.all(
      Array.from(this.clients.keys()).map((provider) => this.getProviderAvailability(provider)),
    );
  }

  async getProviderAvailability(provider: AgentProvider): Promise<ProviderAvailability> {
    const client = this.clients.get(provider);
    if (!client) {
      return {
        provider,
        available: false,
        error: `No client registered for provider '${provider}'`,
      };
    }

    try {
      const available = await client.isAvailable();
      return {
        provider,
        available,
        error: null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn({ err: error, provider }, "Failed to check provider availability");
      return {
        provider,
        available: false,
        error: message,
      };
    }
  }

  clearDraftCommandsCache(): void {
    this.draftCommandsCache.clear();
    for (const client of this.clients.values()) {
      const reset = (client as { clearCommandListingCache?: () => void }).clearCommandListingCache;
      reset?.call(client);
    }
  }

  async listDraftCommands(config: AgentSessionConfig): Promise<AgentSlashCommand[]> {
    const normalizedConfig = await this.normalizeConfig(config, { resolveDefaultModel: false });
    const cacheKey = draftCommandsCacheKey(normalizedConfig);
    const now = Date.now();
    const cached = readDraftCommandsCache(this.draftCommandsCache, cacheKey, now);
    if (cached) {
      if (cached.error !== undefined) {
        throw cached.error instanceof Error ? cached.error : new Error(String(cached.error));
      }
      return withDaemonSlashCommands(cached.commands ?? []);
    }

    const inFlight = this.draftCommandsInFlight.get(cacheKey);
    if (inFlight) {
      return withDaemonSlashCommands(await inFlight);
    }

    const listing = this.listProviderDraftCommands(normalizedConfig)
      .then((commands) => {
        this.draftCommandsCache.set(cacheKey, {
          commands,
          expiresAt: Date.now() + DRAFT_COMMANDS_CACHE_TTL_MS,
        });
        return commands;
      })
      .catch((error) => {
        this.draftCommandsCache.set(cacheKey, {
          error,
          expiresAt: Date.now() + DRAFT_COMMANDS_FAILURE_BACKOFF_MS,
        });
        throw error;
      })
      .finally(() => {
        this.draftCommandsInFlight.delete(cacheKey);
      });
    this.draftCommandsInFlight.set(cacheKey, listing);
    return withDaemonSlashCommands(await listing);
  }

  private async listProviderDraftCommands(
    normalizedConfig: AgentSessionConfig,
  ): Promise<AgentSlashCommand[]> {
    const client = this.requireClient(normalizedConfig.provider);
    if (!normalizedConfig.model) {
      return [];
    }
    const available = await client.isAvailable();
    if (!available) {
      throw new Error(
        `Provider '${normalizedConfig.provider}' is not available. Please ensure the CLI is installed.`,
      );
    }

    if (client.listCommands) {
      return await client.listCommands(normalizedConfig);
    }

    const session = await client.createSession(normalizedConfig);
    try {
      if (!session.listCommands) {
        throw new Error(
          `Provider '${normalizedConfig.provider}' does not support listing commands`,
        );
      }
      return await session.listCommands();
    } finally {
      try {
        await session.close();
      } catch (error) {
        this.logger.warn(
          { err: error, provider: normalizedConfig.provider },
          "Failed to close draft command listing session",
        );
      }
    }
  }

  async listDraftControls(config: AgentSessionConfig): Promise<AgentDraftControls> {
    const normalizedConfig = await this.normalizeConfig(config, { resolveDefaultModel: false });
    const client = this.requireClient(normalizedConfig.provider);
    const options = this.effectiveOptionsFor(
      normalizedConfig.provider,
      normalizedConfig.providerOptions,
    );
    if (!normalizedConfig.model && !client.listControls) {
      return { controls: [], options };
    }
    const available = await client.isAvailable();
    if (!available) {
      throw new Error(
        `Provider '${normalizedConfig.provider}' is not available. Please ensure the CLI is installed.`,
      );
    }

    if (client.listControls) {
      return await client.listControls(normalizedConfig);
    }

    const session = await client.createSession(normalizedConfig);
    try {
      // The options a session opens with, as create would report them, so the controls'
      // selection matches what the first turn runs with.
      return {
        controls: session.controls ?? [],
        options: this.openedEffectiveOptions({ session, launchedOptions: options }),
      };
    } finally {
      try {
        await session.close();
      } catch (error) {
        this.logger.warn(
          { err: error, provider: normalizedConfig.provider },
          "Failed to close draft feature listing session",
        );
      }
    }
  }

  usageSession(id: string) {
    const agent = this.agents.get(id);
    return agent?.session?.usageSession?.() ?? null;
  }

  getAgent(id: string): ManagedAgent | null {
    const agent = this.agents.get(id);
    return agent ? { ...agent } : null;
  }

  async waitForAgentClose(agentId: string): Promise<void> {
    // Loading during reload must wait for the replacement, not resume another writer.
    await this.lifecycleMutationTails.get(agentId);
    await this.inFlightAgentCloses?.get(agentId)?.catch(() => undefined);
  }

  getTimeline(id: string): AgentTimelineItem[] {
    this.requireAgent(id);
    return this.timelineStore.getItems(id).map(stripInjectedFromTimelineItem);
  }

  /** Whether this agent's timeline is in memory, so reading it loads nothing. */
  hasLoadedTimeline(id: string): boolean {
    return this.timelineStore.has(id);
  }

  /**
   * Restores a closed agent's timeline from the snapshot the previous daemon wrote, so its chat
   * opens without resuming the provider. The snapshot is consumed. False when the timeline is
   * already in memory or there is no usable snapshot.
   */
  async restoreTimelineSnapshot(id: string): Promise<boolean> {
    if (!this.paseoHome || this.timelineStore.has(id) || this.agents.has(id)) return false;
    const snapshot = await takeTimelineSnapshot(this.paseoHome, id);
    // The agent may have loaded while the file was read; its own timeline wins.
    if (!snapshot || this.timelineStore.has(id)) return false;
    this.timelineStore.initialize(id, {
      rows: snapshot.rows,
      epoch: snapshot.epoch,
      nextSeq: snapshot.nextSeq,
    });
    return true;
  }

  /** Writes the timeline of a closed, user-visible agent; see timeline-snapshots.ts. */
  private async snapshotClosedTimeline(id: string): Promise<void> {
    if (!this.paseoHome || this.agents.has(id) || !this.timelineStore.has(id)) return;
    const record = await this.registry?.get(id);
    if (!record || record.internal || record.archivedAt) return;
    const state = this.timelineStore.exportState(id);
    if (state.rows.length === 0) return;
    await writeTimelineSnapshot(this.paseoHome, { agentId: id, ...state });
  }

  /**
   * Snapshots every retained timeline. Shutdown runs it after closing all agents, so the next
   * daemon opens these chats from disk while their providers resume in the background.
   */
  async snapshotRetainedTimelines(): Promise<void> {
    for (const id of this.timelineStore.agentIds()) {
      await this.snapshotClosedTimeline(id).catch((error: unknown) => {
        this.logger.warn({ err: error, agentId: id }, "Failed to snapshot a closed timeline");
      });
    }
  }

  /**
   * MCP App HTML with this content hash from the agent's loaded timeline. Live events send a
   * hash instead of the HTML; this answers a hash the daemon-wide store no longer holds.
   */
  findMcpAppHtml(id: string, hash: string): string | null {
    if (!this.timelineStore.has(id)) return null;
    const checked = new Set<string>();
    for (const row of this.timelineStore.getRows(id)) {
      const html = row.item.type === "tool_call" ? row.item.metadata?.mcpAppHtml : undefined;
      if (typeof html !== "string" || checked.has(html)) continue;
      checked.add(html);
      if (hashMcpAppHtml(html) === hash) return html;
    }
    return null;
  }

  /**
   * The full tool call behind a page preview (`detailPreview`), within the same content budget a
   * timeline page used before previews. The newest row wins when a callId repeats across turns
   * and no `turnId` narrows it. Null when the timeline is not loaded or the call is gone.
   */
  findTimelineToolCall(
    id: string,
    callId: string,
    turnId?: string,
  ): Extract<AgentTimelineItem, { type: "tool_call" }> | null {
    if (!this.timelineStore.has(id)) return null;
    const rows = this.timelineStore.getRows(id);
    for (let index = rows.length - 1; index >= 0; index--) {
      const row = rows[index];
      if (row.item.type !== "tool_call" || row.item.callId !== callId) continue;
      if (turnId !== undefined && row.turnId !== undefined && row.turnId !== turnId) continue;
      const item = limitAgentTimelineItemContent(stripInjectedFromTimelineItem(row.item));
      return item.type === "tool_call" ? item : null;
    }
    return null;
  }

  /**
   * Timeline rows for read-only scans such as cross-chat search.
   *
   * Unlike `getTimelineRows`, this never resumes a provider session to answer. Cross-chat
   * search runs on every keystroke across many chats, and waking a provider just to read
   * its transcript costs more than the search. An agent that is not live therefore
   * contributes no rows here; callers that must include it load the chat explicitly,
   * which is why the picker matches unloaded chats by title only.
   */
  async getSearchableTimelineRows(id: string): Promise<AgentTimelineRow[]> {
    if (this.durableTimelineStore) {
      const committed = await this.durableTimelineStore.getCommittedRows(id);
      return projectTimelineRows({ rows: committed, mode: "projected" })
        .map((entry) => Object.assign({ seq: entry.seqEnd }, entry))
        .map(stripInjectedFromTimelineRow);
    }
    return this.timelineStore.getRows(id).map(stripInjectedFromTimelineRow);
  }

  async getTimelineRows(id: string): Promise<AgentTimelineRow[]> {
    this.requireAgent(id);
    const repaired = await this.repairPortedTimelineIfEmpty(id);
    if (this.durableTimelineStore) {
      const committed = await this.durableTimelineStore.getCommittedRows(id);
      return projectTimelineRows({
        rows: repaired ?? committed,
        mode: "projected",
      })
        .map((entry) => Object.assign({ seq: entry.seqEnd }, entry))
        .map(stripInjectedFromTimelineRow);
    }
    return this.timelineStore.getRows(id).map(stripInjectedFromTimelineRow);
  }

  /**
   * A ported chat keeps its history in Paseo, not in the provider: the target
   * session starts empty. Records written before the ported rows were kept (and
   * snapshots taken from an agent that lost them) leave the ported chat blank,
   * so rebuild the timeline once from the still-archived source agent.
   *
   * Runs at most once per agent per daemon process. Returns the rebuilt rows
   * when it recovered something, `null` otherwise.
   */
  async repairPortedTimelineIfEmpty(id: string): Promise<AgentTimelineRow[] | null> {
    if (!this.registry) return null;
    if (this.portedTimelineRepairs.has(id)) return null;
    const record = await this.registry.get(id);
    const migratedFrom = record?.migratedFrom;
    if (!record || !migratedFrom) return null;

    const currentRows = this.timelineStore.has(id) ? this.timelineStore.getRows(id) : [];
    const portedAt = migratedFrom.portedAt ?? new Date().toISOString();
    const portedAtMs = Date.parse(portedAt);
    // Anything older than the port that is already there means the pre-port
    // conversation survived; only the marker is expected before it.
    const hasPrePortRows = currentRows.some(
      (row) => row.item.type !== "porting" && Date.parse(row.timestamp) < portedAtMs,
    );
    if (hasPrePortRows) return null;

    this.portedTimelineRepairs.add(id);
    try {
      await ensureAgentLoaded(migratedFrom.agentId, {
        agentManager: this,
        agentStorage: this.registry,
        logger: this.logger,
        purpose: "history",
      });
      const sourceRows = await this.loadPreviousRowsForPort(migratedFrom.agentId, this.registry);
      if (sourceRows.length === 0) return null;
      const portedRows = buildPortedTimelineRows({
        previousRows: sourceRows,
        fromProvider: migratedFrom.provider,
        toProvider: record.provider,
        portedAt,
      });
      // Keep what happened after the port (the first prompts of the new chat).
      const rows: AgentTimelineRow[] = [...portedRows];
      for (const row of currentRows) {
        if (row.item.type === "porting") continue;
        if (Date.parse(row.timestamp) < portedAtMs) continue;
        rows.push({ seq: rows.length + 1, timestamp: row.timestamp, item: row.item });
      }
      this.timelineStore.initialize(id, {
        rows,
        nextSeq: rows.length + 1,
        timestamp: new Date().toISOString(),
      });
      await this.registry.upsert({
        ...record,
        portedTimeline: rows.map((row) => ({
          seq: row.seq,
          timestamp: row.timestamp,
          item: row.item,
        })) as StoredAgentRecord["portedTimeline"],
      });
      await this.durableTimelineStore?.bulkInsert(id, rows);
      this.logger.info(
        { agentId: id, sourceAgentId: migratedFrom.agentId, rowCount: rows.length },
        "Restored a ported chat's timeline from its source agent",
      );
      return rows;
    } catch (error) {
      this.logger.warn({ err: error, agentId: id }, "Failed to repair ported agent timeline");
      return null;
    }
  }

  /** The timeline head of a loaded agent, or null when this agent is not loaded. Never loads. */
  getLoadedTimelineHead(id: string): { epoch: string; seq: number } | null {
    return this.getAgent(id) ? this.timelineStore.getHead(id) : null;
  }

  /**
   * A page from a timeline kept in memory after its runtime was collected (closing keeps the
   * rows). Serving it resumes nothing; null when the agent is live or its rows are gone.
   *
   * Without this, opening such a chat resumed the provider before answering: for Cursor a CLI
   * spawn and a `session/load` replay of the whole chat, measured at 12 to 17 s, only to serve
   * rows that were already here.
   */
  fetchRetainedTimeline(
    id: string,
    options?: AgentTimelineFetchOptions,
  ): AgentTimelineFetchResult | null {
    if (this.getAgent(id) || !this.timelineStore.has(id)) return null;
    const result = this.timelineStore.fetch(id, options);
    return { ...result, rows: result.rows.map(stripInjectedFromTimelineRow) };
  }

  fetchTimeline(id: string, options?: AgentTimelineFetchOptions): AgentTimelineFetchResult {
    this.requireAgent(id);
    const result = this.timelineStore.fetch(id, options);
    return { ...result, rows: result.rows.map(stripInjectedFromTimelineRow) };
  }

  /**
   * Serve a durable transcript for an agent that has no runtime and must not
   * be loaded just to read it (imported chats). Seeds the in-memory store from
   * the record so later pagination and porting see the same rows.
   */
  fetchImportedTimeline(
    id: string,
    rows: readonly AgentTimelineRow[],
    options?: AgentTimelineFetchOptions,
  ): AgentTimelineFetchResult {
    if (!this.timelineStore.has(id)) {
      this.timelineStore.initialize(id, {
        rows: rows.map((row) => ({ ...row })),
        nextSeq: rows.reduce((next, row) => Math.max(next, row.seq + 1), 1),
        timestamp: new Date().toISOString(),
      });
    }
    const result = this.timelineStore.fetch(id, options);
    return { ...result, rows: result.rows.map(stripInjectedFromTimelineRow) };
  }

  listProviderSubagents(parentAgentId: string): ProviderSubagentDescriptor[] {
    const agent = this.requirePublicAgent(parentAgentId);
    this.materializeTaskWorkers(agent);
    return this.providerSubagents.list(parentAgentId);
  }

  /**
   * Puts multitask `task` tool calls on the provider-subagent list this track reads.
   *
   * Cursor delivers that tool as kind `other`. The row title is the tool's description,
   * and the child timeline keeps the prompt and the result. Already-stored timelines
   * pick the worker up here; a live tool call does the same when it is recorded.
   *
   * @param agent - Parent chat whose timeline may contain task tool calls
   * @param options - `broadcast: false` writes the store without notifying clients
   */
  private materializeTaskWorkers(
    agent: { id: string; provider: string },
    options?: { broadcast?: boolean },
  ): void {
    if (this.materializingTaskWorkers.has(agent.id) || !this.timelineStore.has(agent.id)) {
      return;
    }
    this.materializingTaskWorkers.add(agent.id);
    try {
      const events = syncTaskWorkers({
        parentAgentId: agent.id,
        provider: agent.provider,
        items: this.timelineStore.getItems(agent.id),
        store: this.providerSubagents,
      });
      if (options?.broadcast === false) {
        return;
      }
      for (const event of events) {
        this.dispatch({ type: "provider_subagent", event });
      }
    } finally {
      this.materializingTaskWorkers.delete(agent.id);
    }
  }

  listAgentBackgroundWork(agentId: string): AgentBackgroundWorkItem[] {
    const agent = this.agents.get(agentId);
    if (agent?.internal || (!agent && !this.backgroundWork.summary(agentId))) {
      throw new Error(`Unknown agent '${agentId}'`);
    }
    return this.backgroundWork.list(agentId);
  }

  setDaemonBackgroundWork(input: DaemonBackgroundWorkInput): void {
    this.publishBackgroundWork(input.agentId, this.backgroundWork.setDaemonBackgroundWork(input));
  }

  removeDaemonBackgroundWork(key: DaemonBackgroundWorkKey): void {
    this.publishBackgroundWork(key.agentId, this.backgroundWork.removeDaemonBackgroundWork(key));
  }

  async stopAgentBackgroundWork({
    agentId,
    itemId,
    stopToken,
    canManageAutomation,
  }: StopAgentBackgroundWorkOptions): Promise<void> {
    if (isDaemonBackgroundWorkItem({ id: itemId })) {
      if (this.agents.get(agentId)?.internal) throw new Error(`Unknown agent '${agentId}'`);
      if (!canManageAutomation)
        throw new Error("Managing automation is required to stop daemon background work");
      await this.backgroundWork.stopDaemon(agentId, itemId, stopToken);
      return;
    }
    this.requirePublicAgent(agentId);
    // Inventory events share the session queue; drain events already received before
    // authorizing the token, including a reconnect's ownership revocation.
    await this.sessionEventTails.get(agentId)?.catch(() => undefined);
    const { session } = this.requirePublicAgent(agentId);
    if (!session?.stopBackgroundWork) throw new Error("Background work cannot be stopped");
    const providerItemId = this.backgroundWork.authorizeProviderStop(agentId, itemId, stopToken);
    await session.stopBackgroundWork(providerItemId);
  }

  async getAgentBackgroundWorkOutput({
    agentId,
    itemId,
  }: {
    agentId: string;
    itemId: string;
  }): Promise<AgentBackgroundWorkOutput> {
    if (isDaemonBackgroundWorkItem({ id: itemId })) {
      throw new Error("Output is not available for this background task");
    }
    this.requirePublicAgent(agentId);
    await this.sessionEventTails.get(agentId)?.catch(() => undefined);
    const { session } = this.requirePublicAgent(agentId);
    if (!session?.getBackgroundWorkOutput) throw new Error("Background work output is unavailable");
    const providerItemId = this.backgroundWork.resolveProviderItem(agentId, itemId);
    return session.getBackgroundWorkOutput(providerItemId);
  }

  getAgentBackgroundWorkSummary(agentId: string) {
    return this.backgroundWork.summary(agentId);
  }

  private publishBackgroundWork(agentId: string, items: AgentBackgroundWorkItem[] | null): void {
    if (items) this.dispatch({ type: "background_work", agentId, items });
  }

  private clearProviderBackgroundWork(agentId: string): void {
    this.publishBackgroundWork(agentId, this.backgroundWork.clear(agentId));
  }

  listProviderSubagentActivity(): ProviderSubagentDescriptor[] {
    const publicParentIds = new Set(
      Array.from(this.agents.values())
        .filter((agent) => !agent.internal)
        .map((agent) => agent.id),
    );
    return this.providerSubagents
      .listAll()
      .filter((subagent) => publicParentIds.has(subagent.parentAgentId));
  }

  getProviderSubagent(
    parentAgentId: string,
    subagentId: string,
  ): ProviderSubagentDescriptor | null {
    this.requirePublicAgent(parentAgentId);
    return this.providerSubagents.get(parentAgentId, subagentId);
  }

  fetchProviderSubagentTimeline(
    parentAgentId: string,
    subagentId: string,
    options?: AgentTimelineFetchOptions,
  ): AgentTimelineFetchResult {
    this.requirePublicAgent(parentAgentId);
    return this.providerSubagents.fetchTimeline(parentAgentId, subagentId, options);
  }

  /**
   * Records one Multitask task that never started, on that parent only.
   *
   * The row is a failed provider subagent, so the track shows the error.
   * Other tasks and the parent's workflow mode are left as they are.
   *
   * @param input - Parent chat, the CLI the task asked for, and the error text
   */
  recordMultitaskTaskFailure(input: {
    parentAgentId: string;
    provider: string;
    title: string;
    message: string;
  }): void {
    this.requirePublicAgent(input.parentAgentId);
    const event = this.providerSubagents.apply(input.parentAgentId, input.provider, {
      type: "upsert",
      id: `multitask-task:${randomUUID()}`,
      title: input.title,
      description: input.title,
      subtitle: input.message,
      status: "failed",
    });
    this.dispatch({ type: "provider_subagent", event });
  }

  async createAgent(
    config: AgentSessionConfig,
    agentId: string | undefined,
    options: CreateAgentOptions,
  ): Promise<ManagedAgent> {
    const resolvedAgentId = validateAgentId(agentId ?? this.idFactory(), "createAgent");
    return this.trackAgentRegistrationOperation(
      this.runLifecycleMutation(resolvedAgentId, () =>
        this.createAgentInternal(config, resolvedAgentId, options),
      ),
    );
  }

  /**
   * Opens a stored agent whose provider left no session to resume: its first session, created
   * from the record as it is when the lane reaches it. A write queued ahead (`setMetadata`,
   * `setLabels`) is in that record; one queued behind applies to the live agent.
   */
  createAgentFromRecord(agentId: string): Promise<ManagedAgent> {
    const resolvedAgentId = validateAgentId(agentId, "createAgentFromRecord");
    return this.trackAgentRegistrationOperation(
      this.runLifecycleMutation(resolvedAgentId, async () => {
        const record = await this.requireRegistry().get(resolvedAgentId);
        if (!record) throw new AgentNotFoundError(resolvedAgentId);
        const config = buildSessionConfig(record, {
          validProviders: this.getRegisteredProviderIds(),
        });
        if (!config) {
          throw new Error(
            `Agent ${resolvedAgentId} references unavailable provider '${record.provider}'`,
          );
        }
        return this.createAgentInternal(config, resolvedAgentId, {
          labels: record.labels,
          metadata: record.metadata,
          // The timeline for this id may already be primed (a port seeds it before
          // the chat is opened). Wiping it here is what left a ported chat blank.
          preserveTimeline: true,
          workspaceId: record.workspaceId,
          modelRouterId: record.modelRouterId,
          owner: record.owner,
          background: record.background,
          env: record.launchEnv,
          migratedFrom: record.migratedFrom,
          migratedTo: record.migratedTo,
          portedTimeline: record.portedTimeline as AgentTimelineRow[] | undefined,
          goal: record.goal,
          idleTimeoutMs: record.idleTimeoutMs,
          notifyUser: record.notifyUser,
        });
      }),
    );
  }

  // eslint-disable-next-line complexity -- merge: combined two implementations
  private async createAgentInternal(
    config: AgentSessionConfig,
    resolvedAgentId: string,
    options: CreateAgentOptions,
  ): Promise<ManagedAgent> {
    this.assertAcceptingAgentRegistrations();
    config = this.withConvertedOptions(config);
    if (this.pluginLifecycle && !config.internal) {
      const sent = exposeFeatureValuesToHook(config);
      const request = await this.pluginLifecycle.before("agent.create.before", {
        config: sent,
        env: options.env,
        metadata: options.metadata ?? {},
      });
      // COMPAT(featureValues): added in v0.15.0, remove after 2027-05-01. A plugin written
      // against the previous SDK edits `config.featureValues`.
      config = {
        ...foldHookFeatureValues({
          returned: request.config,
          sent,
          convert: (values) => this.convertLegacyOptions(request.config.provider, values),
        }),
        internal: config.internal,
      };
      options = { ...options, env: request.env, metadata: request.metadata ?? options.metadata };
    }
    if (!options.preserveTimeline) {
      await this.deleteAgentState(resolvedAgentId);
    }
    const disablePaseoTools = options.paseoTools === "none";
    const {
      storedConfig,
      launchConfig: preparedLaunchConfig,
      paseoToolPolicy,
    } = await this.prepareSessionConfig(config, resolvedAgentId, {
      env: options?.env,
      taskTargetLabel: options.labels?.[MULTITASK_TASK_TARGET_LABEL],
      ...(disablePaseoTools ? { paseoTools: "none" as const } : {}),
    });
    const projectInstructions = disablePaseoTools
      ? ""
      : await this.readProjectInstructions(storedConfig.cwd);
    let launchConfig = disablePaseoTools
      ? preparedLaunchConfig
      : this.appendSystemPromptText(
          this.appendSystemPromptText(preparedLaunchConfig, projectInstructions),
          HUB_AUTOMATION_CHAT_INSTRUCTION,
        );
    if (options.labels?.[MAESTRO_CHAT_LABEL] === "1" && this.maestroSkill) {
      const scope = options.labels?.[MAESTRO_SCOPE_LABEL] === "all" ? "all" : "workspace";
      launchConfig = this.appendSystemPromptText(
        launchConfig,
        await this.maestroSkill.systemPrompt({
          scope,
          cwd: storedConfig.cwd,
          ledgerDirectory: this.maestroLedgerDirectory(resolvedAgentId) ?? undefined,
        }),
      );
      await this.ensureMaestroLedger(resolvedAgentId);
    }
    this.requireEnabledProvider(storedConfig.provider);
    const client = await this.requireAvailableClient({
      provider: storedConfig.provider,
    });
    this.paseoToolPolicies.set(resolvedAgentId, paseoToolPolicy);
    const launchContext = await this.buildLaunchContext(
      resolvedAgentId,
      client,
      storedConfig.cwd,
      paseoToolPolicy,
      options?.env,
      {
        reason: "create",
        purpose: "interactive",
        workspaceId: options.workspaceId ?? null,
        title: options.initialTitle ?? storedConfig.title ?? null,
        background: options.background,
        labels: options.labels ?? {},
        metadata: options.metadata ?? {},
      },
      storedConfig.model,
      disablePaseoTools ? "none" : undefined,
    );
    const providerLaunchConfig = this.resolveProviderLaunchConfig(launchConfig, launchContext);
    const createOptions = this.buildCreateSessionOptions(options);
    const launchedOptions = this.launchOptionsFor({ client, own: storedConfig.providerOptions });
    const session = await client.createSession(providerLaunchConfig, launchContext, createOptions);
    await this.requireExternalMcpSupport(session, providerLaunchConfig, launchContext);
    const agent = await this.registerSession(session, storedConfig, resolvedAgentId, {
      launchedOptions,
      labels: options.labels,
      metadata: options.metadata,
      initialTitle: options.initialTitle,
      timeline: options.timeline,
      timelineRows: options.timelineRows,
      timelineNextSeq: options.timelineNextSeq,
      workspaceId: options.workspaceId,
      modelRouterId: options.modelRouterId,
      owner: options.owner,
      migratedFrom: options.migratedFrom,
      migratedTo: options.migratedTo,
      portedTimeline: options.portedTimeline,
      pendingPortedImages: options.portedTimeline?.length ? true : undefined,
      goal: options.goal,
      idleTimeoutMs: options.idleTimeoutMs,
      background: options.background,
      notifyUser: options.notifyUser,
      launchEnv: options.env ? { ...options.env } : undefined,
      historyPrimed: true,
    });
    if (!agent.internal) {
      this.pluginLifecycle?.emit("agent.create.after", {
        agent: describeHookAgent({ ...agent, title: agent.config.title }),
      });
    }
    return agent;
  }

  private buildCreateSessionOptions(options?: {
    persistSession?: boolean;
    sideQuestion?: boolean;
  }): AgentCreateSessionOptions | undefined {
    if (options?.persistSession === undefined && options?.sideQuestion !== true) {
      return undefined;
    }
    return {
      ...(options.persistSession === undefined ? {} : { persistSession: options.persistSession }),
      ...(options.sideQuestion ? { sideQuestion: true } : {}),
    };
  }

  // Reconstruct an agent from provider persistence. Callers should explicitly
  // hydrate timeline history after resume.
  resumeAgentFromPersistence(
    handle: AgentPersistenceHandle,
    overrides?: Partial<AgentSessionConfig>,
    agentId?: string,
    options?: {
      createdAt?: Date;
      updatedAt?: Date;
      lastUserMessageAt?: Date | null;
      labels?: Record<string, string>;
      metadata?: AgentMetadata;
      workspaceId?: string;
      modelRouterId?: string | null;
      owner?: AgentOwner;
      background?: boolean;
      attention?: AttentionState;
      migratedFrom?: StoredAgentRecord["migratedFrom"];
      migratedTo?: StoredAgentRecord["migratedTo"];
      portedTimeline?: AgentTimelineRow[];
      goal?: AgentGoal;
    },
    resumeOptions?: AgentResumeSessionOptions,
  ): Promise<ManagedAgent> {
    const resolvedAgentId = validateAgentId(
      agentId ?? this.idFactory(),
      "resumeAgentFromPersistence",
    );
    return this.trackAgentRegistrationOperation(
      this.runLifecycleMutation(resolvedAgentId, () =>
        this.resumeAgentFromPersistenceInternal(
          handle,
          overrides,
          resolvedAgentId,
          options,
          resumeOptions,
        ),
      ),
    );
  }

  private async resumeAgentFromPersistenceInternal(
    handle: AgentPersistenceHandle,
    overrides?: Partial<AgentSessionConfig>,
    agentId?: string,
    options?: {
      createdAt?: Date;
      updatedAt?: Date;
      lastUserMessageAt?: Date | null;
      labels?: Record<string, string>;
      metadata?: AgentMetadata;
      workspaceId?: string;
      modelRouterId?: string | null;
      owner?: AgentOwner;
      background?: boolean;
      attention?: AttentionState;
      migratedFrom?: StoredAgentRecord["migratedFrom"];
      migratedTo?: StoredAgentRecord["migratedTo"];
      portedTimeline?: AgentTimelineRow[];
      goal?: AgentGoal;
    },
    resumeOptions?: AgentResumeSessionOptions,
  ): Promise<ManagedAgent> {
    this.assertAcceptingAgentRegistrations();
    const resolvedAgentId = validateAgentId(
      agentId ?? this.idFactory(),
      "resumeAgentFromPersistence",
    );
    const metadata = (handle.metadata ?? {}) as Partial<AgentSessionConfig>;
    const mergedConfig = {
      ...metadata,
      ...overrides,
      provider: handle.provider,
    } as AgentSessionConfig;
    // Decide residency from durable state inside the lifecycle lane. A loader may
    // have read the record before a queued archive or restore completed. Residency is
    // settled before the config is prepared, because a history load reads an archived
    // agent whose working directory may be gone.
    const record = this.registry ? await this.registry.get(resolvedAgentId) : null;
    const purpose = await resolveResumePurpose(record, resumeOptions?.purpose, mergedConfig.cwd);
    const currentResumeOptions = { purpose } satisfies AgentResumeSessionOptions;

    const launchEnv = record?.launchEnv;
    const workspaceId = resolveResumeWorkspaceId({ options, record });
    const {
      storedConfig,
      launchConfig: preparedLaunchConfig,
      paseoToolPolicy,
    } = await this.prepareSessionConfig(mergedConfig, resolvedAgentId, {
      purpose,
      env: launchEnv,
    });
    const launchConfig = this.appendSystemPromptText(
      preparedLaunchConfig,
      HUB_AUTOMATION_CHAT_INSTRUCTION,
    );
    const client = this.requireClient(handle.provider);
    const available = await client.isAvailable();
    if (!available) {
      throw new Error(
        `Provider '${handle.provider}' is not available. Please ensure the CLI is installed.`,
      );
    }
    this.paseoToolPolicies.set(resolvedAgentId, paseoToolPolicy);
    const launchContext = await this.buildLaunchContext(
      resolvedAgentId,
      client,
      storedConfig.cwd,
      paseoToolPolicy,
      launchEnv,
      {
        reason: "resume",
        purpose,
        workspaceId,
        title: record?.title ?? mergedConfig.title ?? null,
        background: options?.background,
        ...agentEntityData(record ?? options),
      },
      storedConfig.model,
    );
    const providerLaunchConfig = this.resolveProviderLaunchConfig(launchConfig, launchContext);
    const launchedOptions = this.launchOptionsFor({ client, own: storedConfig.providerOptions });
    const session = await client.resumeSession(
      handle,
      providerLaunchConfig,
      launchContext,
      currentResumeOptions,
    );
    if (purpose === "history") this.historySessions.add(session);
    await this.requireExternalMcpSupport(session, providerLaunchConfig, launchContext);
    return this.registerSession(session, storedConfig, resolvedAgentId, {
      launchedOptions,
      ...options,
      // The caller read its metadata and attention before this turn in the lane; a setMetadata
      // or attention clear queued ahead of it has saved a newer record, the one the open hooks saw.
      ...(record ? { metadata: record.metadata, attention: extractAttention(record) } : {}),
      workspaceId,
      launchEnv,
      persistence:
        purpose === "interactive" && session.persistenceUpdatedOnResume
          ? (session.describePersistence() ?? handle)
          : handle,
      restoring: true,
      idleTimeoutMs: record?.idleTimeoutMs,
    });
  }

  importProviderSession(input: {
    provider: AgentProvider;
    providerHandleId: string;
    cwd: string;
    workspaceId: string;
    labels?: Record<string, string>;
  }): Promise<ManagedAgent> {
    return this.trackAgentRegistrationOperation(this.importProviderSessionInternal(input));
  }

  private async importProviderSessionInternal(input: {
    provider: AgentProvider;
    providerHandleId: string;
    cwd: string;
    workspaceId: string;
    labels?: Record<string, string>;
  }): Promise<ManagedAgent> {
    this.assertAcceptingAgentRegistrations();
    const resolvedAgentId = validateAgentId(this.idFactory(), "importProviderSession");
    this.requireEnabledProvider(input.provider);

    const client = await this.requireAvailableClient({ provider: input.provider });
    if (!client.importSession) {
      throw new Error(`Provider '${input.provider}' does not support importing sessions`);
    }

    const {
      storedConfig,
      launchConfig: preparedLaunchConfig,
      paseoToolPolicy,
    } = await this.prepareSessionConfig(
      {
        provider: input.provider,
        cwd: input.cwd,
      },
      resolvedAgentId,
      { resolveDefaultModel: false },
    );
    const launchConfig = this.appendSystemPromptText(
      preparedLaunchConfig,
      HUB_AUTOMATION_CHAT_INSTRUCTION,
    );
    this.paseoToolPolicies.set(resolvedAgentId, paseoToolPolicy);
    const launchContext = await this.buildLaunchContext(
      resolvedAgentId,
      client,
      storedConfig.cwd,
      paseoToolPolicy,
      undefined,
      {
        reason: "import",
        purpose: "interactive",
        workspaceId: input.workspaceId,
        labels: input.labels ?? {},
      },
      storedConfig.model,
    );
    const providerLaunchConfig = this.resolveProviderLaunchConfig(launchConfig, launchContext);
    const launchedOptions = this.launchOptionsFor({ client, own: storedConfig.providerOptions });
    const imported = await client.importSession(
      {
        providerHandleId: input.providerHandleId,
        cwd: input.cwd,
      },
      { config: providerLaunchConfig, storedConfig, launchContext },
    );
    await this.requireExternalMcpSupport(imported.session, providerLaunchConfig, launchContext);
    let handedToRegistration = false;
    try {
      const runtimeInfo = await imported.session.getRuntimeInfo();
      const importedConfig = await this.normalizeConfig(
        stripInternalPaseoMcpServer({
          ...imported.config,
          model: runtimeInfo.model ?? imported.config.model,
        }),
        { resolveDefaultModel: false },
      );
      const timelineRows = buildImportedTimelineRows(imported.timeline);
      const initialTitle = resolveImportedAgentTitle(importedConfig, timelineRows);

      handedToRegistration = true;
      const agent = await this.registerSession(imported.session, importedConfig, resolvedAgentId, {
        launchedOptions,
        labels: input.labels,
        workspaceId: input.workspaceId,
        timelineRows,
        timelineNextSeq: timelineRows.length + 1,
        persistence: imported.persistence,
        historyPrimed: true,
        initialTitle,
        publishWhenReady: true,
      });
      for (const event of imported.providerSubagentEvents ?? []) {
        const update = this.providerSubagents.apply(agent.id, event.provider, event.event);
        this.dispatch({ type: "provider_subagent", event: update });
      }
      return agent;
    } finally {
      if (!handedToRegistration) {
        await this.closeUnregisteredSession(imported.session);
      }
    }
  }

  // Hot-reload an active agent session with config overrides. By default the
  // in-memory timeline is preserved (used for voice-mode toggles and similar
  // config swaps). When `rehydrateFromDisk` is set, the timeline is wiped so a
  // new epoch is minted and provider history is re-streamed â€” this is what the
  // user-facing "Reload agent" action wants when the on-disk session was
  // mutated outside Paseo.
  reloadAgentSession(
    agentId: string,
    overrides?: Partial<AgentSessionConfig>,
    options?: { rehydrateFromDisk?: boolean },
  ): Promise<ManagedAgent> {
    return this.trackAgentRegistrationOperation(
      this.runLifecycleMutation(agentId, () =>
        this.reloadAgentSessionInternal(agentId, overrides, options),
      ),
    );
  }

  private async reloadAgentSessionInternal(
    agentId: string,
    overrides?: Partial<AgentSessionConfig>,
    options?: { rehydrateFromDisk?: boolean },
  ): Promise<ManagedAgent> {
    this.assertAcceptingAgentRegistrations();
    let existing = this.requireSessionAgent(agentId);
    if (this.hasInFlightRun(agentId)) {
      await this.cancelAgentRunBefore(agentId, "reload");
      existing = this.requireSessionAgent(agentId);
    }
    const rehydrateFromDisk = options?.rehydrateFromDisk ?? false;
    const preservedHistoryPrimed = existing.historyPrimed;
    const preservedLastUsage = existing.lastUsage;
    const preservedLastError = existing.lastError;
    const preservedAttention = existing.attention;
    const handle = existing.persistence;
    const provider = handle?.provider ?? existing.provider;
    const client = this.requireClient(provider);
    const refreshConfig = {
      ...existing.config,
      ...overrides,
      provider,
    } as AgentSessionConfig;
    const {
      storedConfig,
      launchConfig: preparedLaunchConfig,
      paseoToolPolicy,
    } = await this.prepareSessionConfig(refreshConfig, agentId, { env: existing.launchEnv });
    const projectInstructions = await this.readProjectInstructions(storedConfig.cwd);
    const launchConfig = this.appendSystemPromptText(
      this.appendSystemPromptText(preparedLaunchConfig, projectInstructions),
      HUB_AUTOMATION_CHAT_INSTRUCTION,
    );
    const hadPreviousPaseoToolPolicy = this.paseoToolPolicies.has(agentId);
    const previousPaseoToolPolicy = this.paseoToolPolicies.get(agentId);
    const launchContext = await this.buildLaunchContext(
      agentId,
      client,
      storedConfig.cwd,
      paseoToolPolicy,
      existing.launchEnv,
      {
        reason: "refresh",
        purpose: "interactive",
        workspaceId: existing.workspaceId,
        title: await this.resolveInitialPersistedTitle(agentId, existing.config, null),
        background: existing.background,
        labels: existing.labels,
        metadata: existing.metadata,
      },
      storedConfig.model,
    );
    const providerLaunchConfig = this.resolveProviderLaunchConfig(launchConfig, launchContext);
    if (
      Object.keys(stripInternalPaseoMcpServer(providerLaunchConfig).mcpServers ?? {}).length > 0 &&
      existing.session.capabilities.supportsMcpServers !== true
    ) {
      throw this.unsupportedMcpError(providerLaunchConfig, launchContext);
    }

    let session: AgentSession | undefined;
    let closedExisting: ManagedAgentClosed | undefined;
    let handedToRegistration = false;
    try {
      // A persisted thread can have only one writer, even when its turn is idle.
      await this.closeReloadedSession(existing.session, agentId);
      await this.drainSessionEvents(agentId);
      this.cancelRunningProviderSubagents(agentId);
      this.clearProviderBackgroundWork(agentId);
      closedExisting = this.prepareAgentForClosure(existing, "agent reloaded");
      await this.persistSnapshot(closedExisting);
      this.assertAcceptingAgentRegistrations();

      this.paseoToolPolicies.set(agentId, paseoToolPolicy);
      const launchedOptions = this.launchOptionsFor({ client, own: storedConfig.providerOptions });
      session = handle
        ? await client.resumeSession(handle, providerLaunchConfig, launchContext)
        : await client.createSession(providerLaunchConfig, launchContext);
      await this.requireExternalMcpSupport(session, providerLaunchConfig, launchContext);
      this.assertAcceptingAgentRegistrations();

      if (rehydrateFromDisk) {
        // Wipe the in-memory timeline so registerSession mints a new epoch and
        // hydrateTimelineFromProvider re-streams the freshly read provider history.
        this.timelineStore.delete(agentId);
        for (const event of this.providerSubagents.deleteParent(agentId)) {
          this.dispatch({ type: "provider_subagent", event });
        }
      }

      // Preserve existing labels and timeline during reload.
      handedToRegistration = true;
      return this.registerSession(session, storedConfig, agentId, {
        launchedOptions,
        labels: existing.labels,
        metadata: existing.metadata,
        workspaceId: existing.workspaceId,
        owner: existing.owner,
        background: existing.background,
        launchEnv: existing.launchEnv,
        createdAt: existing.createdAt,
        updatedAt: existing.updatedAt,
        lastUserMessageAt: existing.lastUserMessageAt,
        historyPrimed: rehydrateFromDisk ? false : preservedHistoryPrimed,
        lastUsage: preservedLastUsage,
        lastError: preservedLastError,
        attention: preservedAttention,
        migratedFrom: existing.migratedFrom,
        migratedTo: existing.migratedTo,
        portedTimeline: existing.portedTimeline,
        pendingPortedImages: existing.pendingPortedImages,
        goal: existing.goal,
        idleTimeoutMs: existing.idleTimeoutMs,
        restoring: true,
      });
    } catch (error) {
      if (closedExisting) {
        this.emitClosedAgent(closedExisting, { persist: false });
      } else if (this.agents.get(agentId) === existing) {
        existing.lifecycle = "error";
        existing.lastError = error instanceof Error ? error.message : String(error);
        this.raiseErrorAttention(existing);
        this.emitState(existing);
      }
      throw error;
    } finally {
      if (!handedToRegistration) {
        this.detachPluginTools(agentId);
        if (hadPreviousPaseoToolPolicy) {
          this.paseoToolPolicies.set(agentId, previousPaseoToolPolicy);
        } else {
          this.paseoToolPolicies.delete(agentId);
        }
        if (session) {
          await this.closeUnregisteredSession(session);
        }
      }
    }
  }

  private async closeReloadedSession(session: AgentSession, agentId: string): Promise<void> {
    let operation = this.reloadedSessionCloses.get(session);
    if (!operation) {
      operation = session.close();
      this.reloadedSessionCloses.set(session, operation);
      // Keep pending closes across request timeouts; a retry must await the same release.
      void operation.catch(() => this.reloadedSessionCloses.delete(session));
    }
    const result = await this.waitWithTimeout({
      operation,
      timeoutMs: this.rescueTimeouts.reloadSessionCloseMs,
      onLateError: (error) => {
        this.logger.warn(
          { err: error, agentId },
          "Previous session close failed after refresh timeout",
        );
      },
    });
    if (result === "timed_out") {
      throw new Error("Timed out closing previous session during refresh");
    }
  }

  private async waitWithTimeout(options: TimeoutOptions): Promise<TimeoutResult> {
    let didTimeOut = false;
    let timer: NodeJS.Timeout | null = null;
    const operation = options.operation
      .then((): TimeoutResult => "completed")
      .catch((error) => {
        if (didTimeOut) {
          options.onLateError?.(error);
          return "timed_out" as const;
        }
        throw error;
      });

    try {
      return await Promise.race([
        operation,
        new Promise<TimeoutResult>((resolvePromise) => {
          timer = setTimeout(() => {
            didTimeOut = true;
            resolvePromise("timed_out");
          }, options.timeoutMs);
        }),
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  /**
   * The archived snapshot of an internal agent, for a while after archive.
   * Null once it has expired or was never an internal agent.
   */
  getRetiredInternalAgent(agentId: string): RetiredInternalAgent | null {
    const entry = this.retiredInternalAgents.get(agentId);
    if (!entry) {
      return null;
    }
    if (entry.expiresAt <= Date.now()) {
      this.retiredInternalAgents.delete(agentId);
      return null;
    }
    return { record: entry.record, lastMessage: entry.lastMessage };
  }

  private retireInternalAgent(entry: RetiredInternalAgent): void {
    const now = Date.now();
    for (const [agentId, retired] of this.retiredInternalAgents) {
      if (retired.expiresAt <= now) {
        this.retiredInternalAgents.delete(agentId);
      }
    }
    while (this.retiredInternalAgents.size >= RETIRED_INTERNAL_AGENT_LIMIT) {
      const oldest = this.retiredInternalAgents.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.retiredInternalAgents.delete(oldest);
    }
    this.retiredInternalAgents.set(entry.record.id, {
      ...entry,
      expiresAt: now + RETIRED_INTERNAL_AGENT_TTL_MS,
    });
  }

  /** Capture runtime capabilities without handing lifecycle ownership to the collector. */
  getRuntimeCleanupCandidates(): RuntimeCleanupCandidate[] {
    if (!this.registry) return [];
    const candidates: RuntimeCleanupCandidate[] = [];
    for (const agent of this.agents.values()) {
      const updatedAt = agent.updatedAt;
      let identity = this.runtimeCleanupIdentities.get(agent.session);
      if (!identity) {
        identity = Object.freeze({ openedAt: Date.now() });
        this.runtimeCleanupIdentities.set(agent.session, identity);
      }
      const isEligible = () =>
        this.agents.get(agent.id) === agent &&
        agent.updatedAt === updatedAt &&
        this.runtimeHasNoPendingWork(agent);
      candidates.push({
        identity,
        agentId: agent.id,
        parentAgentId: getParentAgentIdFromLabels(agent.labels) ?? undefined,
        provider: agent.provider,
        sessionId: agent.persistence?.sessionId ?? null,
        lastActivityAt: Math.max(updatedAt.getTime(), this.runtimeLoadedAt.get(agent.session) ?? 0),
        isEligible,
        canStopRuntime: agent.session.canStopRuntime?.bind(agent.session),
        closeIfEligible: async (revalidate) => {
          if (!agent.persistence?.sessionId) return false;
          // Block prompt admission before entering the close lane. A skipped close also
          // releases this barrier, so the waiting prompt keeps the existing runtime.
          this.collectingRuntimes.add(agent.id);
          try {
            const closed = await this.runLifecycleMutation(agent.id, () =>
              this.closeAgentRuntime(agent.id, () => isEligible() && revalidate()),
            );
            // The rows stay in memory; the snapshot is for a daemon restart before it reopens.
            if (closed) {
              this.trackBackgroundTask(
                this.snapshotClosedTimeline(agent.id).catch((error: unknown) => {
                  this.logger.warn(
                    { err: error, agentId: agent.id },
                    "Failed to snapshot a closed timeline",
                  );
                }),
              );
            }
            return closed;
          } finally {
            this.collectingRuntimes.delete(agent.id);
          }
        },
      });
    }
    return candidates;
  }

  private runtimeHasNoPendingWork(agent: LiveManagedAgent): boolean {
    return (
      agent.lifecycle === "idle" &&
      !agent.internal &&
      agent.activeForegroundTurnId === null &&
      !this.runs.hasRun(agent.id) &&
      !agent.pendingReplacement &&
      agent.pendingPermissions.size === 0 &&
      agent.inFlightPermissionResponses.size === 0 &&
      (this.collectingRuntimes.has(agent.id) || !this.lifecycleMutationTails.has(agent.id)) &&
      !this.foregroundMutationTails.has(agent.id) &&
      !this.replacementMutationTails.has(agent.id) &&
      !this.sessionEventTails.has(agent.id) &&
      !this.providerSubagents.list(agent.id).some((child) => child.status === "running")
    );
  }

  closeAgent(agentId: string): Promise<void> {
    const existing = this.inFlightAgentCloses.get(agentId);
    if (existing) {
      return existing;
    }

    const close = this.runLifecycleMutation(agentId, async () => {
      // A preceding reload or archive may already have closed the durable agent.
      if (this.agents.has(agentId)) await this.closeAgentRuntime(agentId);
    });
    this.inFlightAgentCloses.set(agentId, close);
    const clearClose = () => {
      if (this.inFlightAgentCloses.get(agentId) === close) {
        this.inFlightAgentCloses.delete(agentId);
      }
    };
    void close.then(clearClose, clearClose);
    return close;
  }

  private async closeAgentRuntime(agentId: string, canClose?: () => boolean): Promise<boolean> {
    const agent = this.requireAgent(agentId);
    this.logger.trace(
      {
        agentId,
        provider: agent.provider,
        sessionId: agent.persistence?.sessionId ?? undefined,
        turnId: agent.activeForegroundTurnId ?? undefined,
        lifecycle: agent.lifecycle,
        activeForegroundTurnId: agent.activeForegroundTurnId,
        pendingPermissions: agent.pendingPermissions.size,
      },
      "agent.manager.close.start",
    );
    await this.drainSessionEvents(agentId);
    if (canClose && !canClose()) return false;
    // Retain ownership until shutdown succeeds. A failed close may still own a
    // native writer, so publishing a resumable closed snapshot would orphan it.
    await agent.session.close();
    await this.drainSessionEvents(agentId);
    this.cancelRunningProviderSubagents(agentId);
    // close() drops the session's subscribers before the provider could report an empty list.
    this.clearProviderBackgroundWork(agentId);
    const closedAgent = this.prepareAgentForClosure(agent, "agent closed");

    let persistError: unknown;
    try {
      await this.persistSnapshot(closedAgent);
    } catch (error) {
      persistError = error;
    }
    this.detachPluginTools(agentId);
    this.emitClosedAgent(closedAgent, { persist: false });
    this.logger.trace(
      {
        agentId,
        provider: closedAgent.provider,
        sessionId: closedAgent.persistence?.sessionId ?? undefined,
      },
      "agent.manager.close.complete",
    );

    if (persistError !== undefined) {
      throw persistError;
    }
    return true;
  }

  private cancelRunningProviderSubagents(parentAgentId: string): void {
    for (const subagent of this.providerSubagents.list(parentAgentId)) {
      if (subagent.status !== "running") {
        continue;
      }
      const event = this.providerSubagents.apply(parentAgentId, subagent.provider, {
        type: "upsert",
        id: subagent.id,
        status: "canceled",
      });
      this.dispatch({ type: "provider_subagent", event });
    }
  }

  async archiveAgent(agentId: string, archivedAt?: string): Promise<{ archivedAt: string }> {
    return this.runLifecycleMutation(agentId, () => this.archiveAgentUnlocked(agentId, archivedAt));
  }

  private async archiveAgentUnlocked(
    agentId: string,
    requestedArchivedAt?: string,
  ): Promise<{ archivedAt: string }> {
    const agent = this.requireAgent(agentId);
    if (agent.internal) {
      // Nothing about an internal agent is on disk, and archiving must not put
      // it there. Its final snapshot is kept in memory for a while (see
      // getRetiredInternalAgent); the runtime is closed and the committed
      // timeline dropped, so `getAgent` returns null from here on.
      const archivedAt = requestedArchivedAt ?? new Date().toISOString();
      const lastMessage = await this.getLastAssistantMessage(agentId);
      const record = buildArchivedAgentRecord(
        toStoredAgentRecord(agent, { title: agent.config.title ?? null, internal: true }),
        { archivedAt, updatedAt: archivedAt },
      );
      await this.closeAgentRuntime(agentId);
      await this.deleteAgentState(agentId);
      this.retireInternalAgent({ record, lastMessage });
      await this.cascadeArchiveChildren(record);
      return { archivedAt };
    }
    if (!this.registry) {
      throw new Error("Agent storage is not configured");
    }

    await this.registry.applySnapshot(agent, {
      internal: agent.internal,
    });
    const stored = await this.registry.get(agentId);
    if (!stored) {
      throw new Error(`Agent ${agentId} not found in storage after snapshot`);
    }

    const archivedRecord = await this.markRecordArchived(stored, requestedArchivedAt);
    const { archivedAt } = archivedRecord;
    agent.updatedAt = new Date(archivedRecord.updatedAt);
    await this.closeAgentRuntime(agentId);
    await this.syncNativeArchiveState(stored.provider, stored.persistence, "archive");
    this.discardRetainedAgentState(agentId);

    await this.cascadeArchiveChildren(archivedRecord);
    await deleteSideChat(this.registry.directory(), agentId);

    return { archivedAt };
  }

  // Children created via the MCP `create_agent` tool carry the parent-agent-id
  // label pointing back at the caller. Archiving the parent cascades to those
  // children so subagent fleets don't outlive their orchestrator. Detached
  // handoff agents omit this label, so they stand outside the cascade.
  private async cascadeArchiveChildren(
    parent: Pick<ArchivedStoredAgentRecord, "id" | "workspaceId" | "archivedAt">,
  ): Promise<void> {
    const registry = this.registry;
    if (!registry) {
      return;
    }
    const parentAgentId = parent.id;
    const records = await registry.listActive();
    for (const record of records) {
      if (record.archivedAt) {
        continue;
      }
      if (record.labels?.[PARENT_AGENT_ID_LABEL] !== parentAgentId) {
        continue;
      }
      const child = await registry.get(record.id);
      if (!child || child.archivedAt || child.labels?.[PARENT_AGENT_ID_LABEL] !== parentAgentId) {
        continue;
      }
      await this.runLifecycleMutation(child.id, async () => {
        const currentChild = await registry.get(child.id);
        if (
          !currentChild ||
          currentChild.archivedAt ||
          currentChild.labels?.[PARENT_AGENT_ID_LABEL] !== parentAgentId
        ) {
          return;
        }
        if (shouldDetachFromArchivedParent(parent, currentChild)) {
          const detached = await this.detachAgentUnlocked(currentChild.id);
          if (!detached.live) {
            this.dispatchStoredAgentState(detached.record);
          }
        } else if (this.agents.has(currentChild.id)) {
          await this.archiveAgentUnlocked(currentChild.id, parent.archivedAt);
        } else {
          await this.archiveSnapshotUnlocked(currentChild.id, parent.archivedAt);
        }
      });
    }
    // Internal children never reach storage, so the scan above cannot see them.
    // They have no tab to keep open and no listing to detach into, so they
    // always archive with the parent.
    for (const child of Array.from(this.agents.values())) {
      if (!child.internal || getParentAgentIdFromLabels(child.labels) !== parentAgentId) {
        continue;
      }
      await this.runLifecycleMutation(child.id, async () => {
        const current = this.agents.get(child.id);
        if (!current || getParentAgentIdFromLabels(current.labels) !== parentAgentId) {
          return;
        }
        await this.archiveAgentUnlocked(current.id, parent.archivedAt);
      });
    }
  }

  private async markRecordArchived(
    record: StoredAgentRecord,
    archivedAt = new Date().toISOString(),
  ): Promise<ArchivedStoredAgentRecord> {
    const archivedRecord = await this.persistArchivedRecord(record, {
      archivedAt: record.archivedAt ?? archivedAt,
      updatedAt: archivedAt,
    });

    if (this.agents.has(record.id)) {
      this.notifyAgentState(record.id);
    } else if (!archivedRecord.internal) {
      this.dispatchStoredAgentState(archivedRecord);
    }

    await this.fireAgentArchived(record.id);

    return archivedRecord;
  }

  private async persistArchivedRecord(
    record: StoredAgentRecord,
    options: { archivedAt: string; updatedAt: string },
  ): Promise<ArchivedStoredAgentRecord> {
    const archivedRecord = buildArchivedAgentRecord(record, options);
    await this.requireRegistry().upsert(archivedRecord);
    if (!record.archivedAt && !record.internal) {
      this.pluginLifecycle?.emit("agent.archive.after", {
        agent: describeHookAgent(archivedRecord),
        archivedAt: archivedRecord.archivedAt,
      });
    }
    return archivedRecord;
  }

  private async fireAgentArchived(agentId: string): Promise<void> {
    const callback = this.onAgentArchived;
    if (!callback) {
      return;
    }
    try {
      await callback(agentId);
    } catch (error) {
      this.logger.warn({ err: error, agentId }, "onAgentArchived callback failed");
    }
  }

  private dispatchStoredAgentState(record: StoredAgentRecord): void {
    const updatedAt = new Date(record.updatedAt);
    const attention = extractAttention(record);
    this.dispatch({
      type: "agent_state",
      agent: {
        id: record.id,
        provider: record.provider,
        cwd: record.cwd,
        workspaceId: record.workspaceId,
        owner: record.owner,
        session: null,
        capabilities: STORED_AGENT_CAPABILITIES,
        config: buildStoredAgentConfig(record),
        runtimeInfo: record.runtimeInfo,
        lifecycle: "closed",
        createdAt: new Date(record.createdAt),
        updatedAt,
        availableModes: [],
        controls: record.controls,
        effectiveOptions: this.effectiveOptionsFor(
          record.provider,
          record.config?.providerOptions ?? undefined,
        ),
        currentModeId: record.lastModeId ?? null,
        pendingPermissions: new Map(),
        bufferedPermissionResolutions: new Map(),
        inFlightPermissionResponses: new Set(),
        pendingReplacement: false,
        activeForegroundTurnId: null,
        activeTurnId: null,
        activeTurnStartedAt: null,
        foregroundTurnWaiters: new Set(),
        finalizedForegroundTurnIds: new Set(),
        unsubscribeSession: null,
        persistence: record.persistence ?? null,
        historyPrimed: true,
        lastUserMessageAt: record.lastUserMessageAt ? new Date(record.lastUserMessageAt) : null,
        lastUsage: undefined,
        lastError: record.lastError ?? undefined,
        attention,
        internal: record.internal,
        background: record.background,
        labels: record.labels,
        metadata: record.metadata,
      },
    });
  }

  // Mode, model, thinking and options change inside the agent's lifecycle lane, like every other
  // mutation of one agent. A provider session therefore never has two of `setMode`, `setModel`,
  // `setThinkingOption` and `applyOptions` in flight at once, and none of them overlaps an open,
  // reload or close; providers do no sequencing of their own.

  async setAgentMode(agentId: string, modeId: string): Promise<AgentProviderNotice | null> {
    return this.runLifecycleMutation(agentId, () =>
      this.withLiveInteractiveSessionUnlocked(agentId, async (agent) => {
        const notice = (await agent.session.setMode(modeId)) ?? null;
        await this.drainSessionEvents(agentId);
        const currentMode = (await agent.session.getCurrentMode()) ?? modeId;
        agent.config.modeId = currentMode ?? undefined;
        agent.currentModeId = currentMode;
        // Update runtimeInfo to reflect the new mode
        if (agent.runtimeInfo) {
          agent.runtimeInfo = { ...agent.runtimeInfo, modeId: currentMode };
        }
        this.touchUpdatedAt(agent);
        this.emitState(agent);
        return notice;
      }),
    );
  }

  /**
   * Switches the daemon-level workflow mode. Read-only modes also switch the
   * live provider session to its own read-only mode; the workflow instruction
   * itself is prepended to every prompt at dispatch. Passing null restores the
   * default `agent` mode and the provider mode it had before Plan/Ask.
   */
  async setAgentWorkflowMode(
    agentId: string,
    workflowModeId: string | null,
  ): Promise<string | null> {
    const normalized =
      workflowModeId === null || workflowModeId.trim() === "" ? null : workflowModeId.trim();
    if (normalized !== null && !isWorkflowModeId(normalized)) {
      throw new Error(`Unknown workflow mode: ${normalized}`);
    }

    const liveAgent = this.agents.get(agentId);
    if (liveAgent?.session) {
      await this.applyLiveWorkflowMode(liveAgent, normalized);
      return normalized;
    }

    const storedRecord = this.registry ? await this.registry.get(agentId) : null;
    if (!storedRecord) {
      throw new Error(`Agent ${agentId} not found`);
    }
    await this.registry!.upsert({
      ...storedRecord,
      config: { ...storedRecord.config, workflowModeId: normalized },
      updatedAt: new Date().toISOString(),
    });
    return normalized;
  }

  async setAgentChatMode(
    agentId: string,
    mode: MaestroChatMode,
    scope?: MaestroScope,
  ): Promise<{ mode: MaestroChatMode; applied: "now" | "next-message" }> {
    // Keep the label write and provider reload in one lifecycle lane. Two quick clicks or a
    // concurrent Auto Accept update used to interleave between those steps and leave the label
    // and the loaded system prompt describing different modes.
    return this.runLifecycleMutation(agentId, () =>
      this.setAgentChatModeUnlocked(agentId, mode, scope),
    );
  }

  private async setAgentChatModeUnlocked(
    agentId: string,
    mode: MaestroChatMode,
    scope?: MaestroScope,
  ): Promise<{ mode: MaestroChatMode; applied: "now" | "next-message" }> {
    const live = this.agents.get(agentId);
    if (!live) {
      throw new Error(`Agent ${agentId} is not loaded`);
    }
    const chat = mode === "chat";
    const maestro = mode === "maestro";
    const nextScope = scope ?? getMaestroScope(live.labels);
    const labelMatches =
      (live.labels?.[OPENUI_CHAT_LABEL] === "1") === chat &&
      isMaestroChat(live.labels) === maestro &&
      (!maestro || getMaestroScope(live.labels) === nextScope);
    if (labelMatches && !this.pendingChatModeReload.has(agentId)) {
      return { mode, applied: "now" };
    }
    if (maestro && !this.maestroSkill) {
      throw new Error("Maestro skill is unavailable on this daemon");
    }

    // The marker means "the persisted mode still needs a provider reload". Set it before
    // mutating metadata so a failed label write cannot leave a fast-path success behind.
    this.pendingChatModeReload.set(agentId, mode);
    if (maestro) {
      live.config.systemPrompt = await this.loadMaestroPrompt(live, agentId, nextScope);
    } else {
      live.config.systemPrompt = chat ? OPENUI_SYSTEM_PROMPT : undefined;
    }
    if (!labelMatches) {
      // Labels are applied as a patch: `null` deletes the key. Passing the full
      // label map instead would leave the key behind, so the switch never landed.
      const labels: Record<string, string | null> = {
        [OPENUI_CHAT_LABEL]: chat ? "1" : null,
        [MAESTRO_CHAT_LABEL]: maestro ? "1" : null,
        [MAESTRO_SCOPE_LABEL]: null,
      };
      if (maestro) Object.assign(labels, maestroChatLabels(scope ?? "workspace"));
      await this.updateAgentMetadataUnlocked(agentId, { labels });
      const updated = this.agents.get(agentId);
      if (updated) {
        this.refreshSessionPersistence(updated);
        this.touchUpdatedAt(updated);
        this.emitState(updated);
      }
    }

    // Keep the marker on failure so retrying the same mode does not take the label fast path
    // while the session is closed.
    if (this.hasInFlightRun(agentId)) {
      return { mode, applied: "next-message" };
    }
    await this.trackAgentRegistrationOperation(
      this.reloadAgentSessionInternal(agentId, { systemPrompt: live.config.systemPrompt }),
    );
    this.pendingChatModeReload.delete(agentId);
    return { mode, applied: "now" };
  }

  /**
   * Applies a chat/agent switch that ran during a turn. Called before every prompt so the next
   * message is the first one answered with the new system prompt.
   */
  async applyPendingChatMode(agentId: string): Promise<void> {
    if (!this.pendingChatModeReload.has(agentId)) {
      return;
    }
    const live = this.agents.get(agentId);
    if (!live || this.hasInFlightRun(agentId)) {
      return;
    }
    this.pendingChatModeReload.delete(agentId);
    await this.reloadAgentSession(agentId, { systemPrompt: live.config.systemPrompt });
  }

  private async loadMaestroPrompt(
    live: LiveManagedAgent,
    agentId: string,
    scope: MaestroScope,
  ): Promise<string> {
    if (!this.maestroSkill) throw new Error("Maestro skill is unavailable on this daemon");
    const prompt = await this.maestroSkill.systemPrompt({
      scope,
      cwd: live.cwd,
      ledgerDirectory: this.maestroLedgerDirectory(agentId) ?? undefined,
    });
    await this.ensureMaestroLedger(agentId);
    return prompt;
  }

  private maestroLedgerDirectory(agentId: string): string | null {
    if (!this.paseoHome) return null;
    return join(this.paseoHome, maestroLedgerRelativePath(agentId));
  }

  /** Creates the per-chat ledger once. Maestro itself writes the rest of the files. */
  private async ensureMaestroLedger(agentId: string): Promise<void> {
    const directory = this.maestroLedgerDirectory(agentId);
    if (!directory) return;
    await mkdir(directory, { recursive: true });
    const runPath = join(directory, "run.json");
    try {
      await stat(runPath);
    } catch {
      await writeFile(
        runPath,
        JSON.stringify(
          {
            chatId: agentId,
            createdAt: new Date().toISOString(),
            phase: "intake",
            workers: [],
          },
          null,
          2,
        ),
        "utf8",
      );
    }
  }

  /**
   * Injects the current Maestro ledger into every turn. After a context reset the
   * model has no memory of the run, so the daemon re-reads the ledger on disk and
   * puts a short digest in the prompt. The timeline still shows only what the user typed.
   */
  async planMaestroTurn(agentId: string, prompt: AgentPromptInput): Promise<SkillTurnPlan | null> {
    if (typeof prompt !== "string" || prompt.trimStart().startsWith("/")) return null;
    if (parseAgentMessage(prompt)) return null;
    const agent = this.agents.get(agentId);
    if (!agent || !isMaestroChat(agent.labels)) return null;
    const directory = this.maestroLedgerDirectory(agentId);
    if (!directory) return null;
    const read = async (name: string): Promise<string> => {
      try {
        return await readFile(join(directory, name), "utf8");
      } catch {
        return "";
      }
    };
    const [run, workers] = await Promise.all([read("run.json"), read("workers.jsonl")]);
    const text = this.maestroLedgerDigest(agentId, run, workers).slice(0, 4000);
    return {
      prompt: `${prompt}\n\n[MAESTRO_LEDGER]\n${text}\n[/MAESTRO_LEDGER]`,
      submittedPromptText: prompt,
    };
  }

  private maestroLedgerDigest(agentId: string, run: string, workers: string): string {
    const workerLines = workers
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .slice(-20);
    const digest = [`run.json: ${run.trim() || "(empty)"}`];
    if (isDaemonMaestroLedgerPlaceholder(run)) {
      digest.push("run.json is the daemon placeholder written when the chat started.");
    }
    if (workerLines.length > 0) digest.push(`workers.jsonl (latest):\n${workerLines.join("\n")}`);
    const liveWorkers = this.describeLiveMaestroWorkers(agentId);
    if (liveWorkers.length > 0) digest.push(`live worker chats:\n${liveWorkers.join("\n")}`);
    return digest.join("\n");
  }

  private describeLiveMaestroWorkers(parentAgentId: string): string[] {
    const lines: string[] = [];
    for (const child of this.agents.values()) {
      if (getParentAgentIdFromLabels(child.labels) !== parentAgentId) continue;
      const title = child.config.title?.trim() || child.id;
      lines.push(`- ${child.id} ${child.lifecycle} ${title}`);
    }
    lines.sort();
    return lines;
  }

  private async applyLiveWorkflowMode(
    agent: LiveManagedAgent,
    normalized: string | null,
  ): Promise<void> {
    const currentWorkflowId = agent.config.workflowModeId ?? null;
    if (currentWorkflowId === normalized) {
      return;
    }
    const nextConfig = { ...agent.config, workflowModeId: normalized ?? undefined };
    // Publish before any await. A turn snapshot or the prompt rebuild can emit
    // while this is in flight, and that payload has to carry the mode the user
    // just chose. A failed reload or prompt update puts the previous mode back.
    agent.config.workflowModeId = normalized ?? undefined;
    const restorePreviousMode = async (): Promise<void> => {
      const live = this.agents.get(agent.id);
      if (live) {
        live.config.workflowModeId = currentWorkflowId ?? undefined;
        this.touchUpdatedAt(live);
        this.emitState(live);
        return;
      }
      agent.config.workflowModeId = currentWorkflowId ?? undefined;
      if (!this.registry) return;
      const stored = await this.registry.get(agent.id);
      if (!stored) return;
      await this.registry.upsert({
        ...stored,
        config: { ...stored.config, workflowModeId: currentWorkflowId },
        updatedAt: new Date().toISOString(),
      });
    };
    const handoff = workflowChangeNotice(currentWorkflowId, normalized);
    if (agent.session.setDaemonAppendSystemPrompt) {
      try {
        const base = await this.buildLaunchSystemPrompt(nextConfig, agent.id);
        const prompt = [base?.trim(), handoff]
          .filter((part) => part && part.length > 0)
          .join("\n\n");
        await agent.session.setDaemonAppendSystemPrompt(
          prompt.length > 0 ? prompt : null,
          normalized,
        );
      } catch (error) {
        await restorePreviousMode();
        throw error;
      }
      if (handoff) this.pendingWorkflowHandoff.set(agent.id, handoff);
      this.refreshSessionPersistence(agent);
      this.touchUpdatedAt(agent);
      this.emitState(agent);
      await this.steerLiveWorkflowChange(agent, handoff);
      return;
    }
    // Providers that cannot replace the prompt in place need a reload so the
    // next turn does not keep running on the previous workflow instructions.
    if (!this.hasInFlightRun(agent.id)) {
      try {
        await this.reloadAgentSession(agent.id, { workflowModeId: normalized ?? undefined });
      } catch (error) {
        await restorePreviousMode();
        throw error;
      }
      if (handoff) this.pendingWorkflowHandoff.set(agent.id, handoff);
      return;
    }
    if (handoff) this.pendingWorkflowHandoff.set(agent.id, handoff);
    this.touchUpdatedAt(agent);
    this.emitState(agent);
  }

  /**
   * A running turn already has the previous workflow in its prompt. Steering
   * the change notice in, without a chat bubble, is what makes the switch
   * apply to that turn.
   */
  private async steerLiveWorkflowChange(agent: LiveManagedAgent, handoff: string): Promise<void> {
    if (!handoff || !this.hasInFlightRun(agent.id) || !agent.session.steerActiveTurn) return;
    const expectedTurnId = agent.activeForegroundTurnId ?? agent.activeTurnId;
    if (!expectedTurnId) return;
    try {
      await agent.session.steerActiveTurn(wrapWorkflowInstruction(handoff), { expectedTurnId });
    } catch (error) {
      this.logger.warn(
        { err: error, agentId: agent.id },
        "Workflow change could not be steered into the running turn",
      );
    }
  }

  async setAgentModel(agentId: string, modelId: string | null): Promise<void> {
    return this.runLifecycleMutation(agentId, () =>
      this.withLiveInteractiveSessionUnlocked(agentId, async (agent) => {
        const normalizedModelId =
          typeof modelId === "string" && modelId.trim().length > 0 ? modelId : null;

        const selection = await agent.session.setModel?.(normalizedModelId);
        await this.drainSessionEvents(agentId);

        // A reset clears the preference even when the provider retains its active model.
        let effectiveModelId = normalizedModelId;
        if (normalizedModelId !== null && selection) effectiveModelId = selection.model;

        agent.config.model = effectiveModelId ?? undefined;
        if (agent.runtimeInfo) {
          agent.runtimeInfo = { ...agent.runtimeInfo, model: effectiveModelId };
        }
        // A model switch is the user's answer to a failed provider turn. Do not
        // leave the old error pinned to the agent while the new model starts.
        agent.lastError = undefined;
        if (agent.lifecycle === "error") {
          Object.assign(agent, { lifecycle: "idle" satisfies AgentLifecycleStatus });
        }
        this.refreshSessionPersistence(agent);
        this.touchUpdatedAt(agent);
        this.emitState(agent);
      }),
    );
  }

  async setAgentThinkingOption(
    agentId: string,
    thinkingOptionId: string | null,
  ): Promise<AgentProviderNotice | null> {
    return this.runLifecycleMutation(agentId, () =>
      this.withLiveInteractiveSessionUnlocked(agentId, async (agent) => {
        const normalizedThinkingOptionId =
          typeof thinkingOptionId === "string" && thinkingOptionId.trim().length > 0
            ? thinkingOptionId
            : null;

        let notice: AgentProviderNotice | null = null;
        if (agent.session.setThinkingOption) {
          notice = (await agent.session.setThinkingOption(normalizedThinkingOptionId)) ?? null;
        }
        await this.drainSessionEvents(agentId);

        let effectiveThinkingOptionId = normalizedThinkingOptionId;
        const runtimeInfo = await agent.session.getRuntimeInfo();
        if (runtimeInfo.thinkingOptionId !== undefined) {
          effectiveThinkingOptionId = runtimeInfo.thinkingOptionId;
        }

        agent.config.thinkingOptionId = effectiveThinkingOptionId ?? undefined;
        if (agent.runtimeInfo) {
          agent.runtimeInfo = {
            ...agent.runtimeInfo,
            thinkingOptionId: effectiveThinkingOptionId,
          };
        }
        this.touchUpdatedAt(agent);
        this.emitState(agent);
        return notice;
      }),
    );
  }

  /**
   * Applies an options patch to a running agent (see `AgentSession.applyOptions`). The provider
   * gets each key the patch touches, resolved against the `config.json` defaults, with `null`
   * where nothing is set. The patch and whatever the provider says it ended up with are stored in
   * one step once the provider accepts. Patches to one agent run one at a time, in arrival order.
   */
  async setAgentOptions(agentId: string, requested: ProviderOptionsPatch): Promise<void> {
    return this.runLifecycleMutation(agentId, () =>
      this.withLiveInteractiveSessionUnlocked(agentId, async (agent) => {
        const patch = this.convertLegacyOptions(agent.provider, requested);
        let ended: ProviderOptionsPatch = {};
        let sent: ProviderOptionsPatch = {};
        if (Object.keys(patch).length > 0) {
          // A provider that cannot apply options to a running agent must not store them either.
          if (!agent.session.applyOptions) {
            throw new ProviderOptionsValidationError(
              agent.provider,
              Object.keys(patch).map((key) => ({
                path: [key],
                message: "cannot change on a running session; it applies when the agent is opened",
              })),
            );
          }
          const set = Object.fromEntries(
            Object.entries(patch).filter(([, value]) => value != null),
          );
          const resolved = this.effectiveOptionsFor(agent.provider, set);
          sent = Object.fromEntries(Object.keys(patch).map((key) => [key, resolved[key] ?? null]));
          const modelBefore = agent.runtimeInfo?.model;
          ended = (await agent.session.applyOptions(sent)) ?? {};
          // Changes the provider made on its own while applying are older than its final answer.
          await this.drainSessionEvents(agentId);
          await this.refreshRuntimeInfo(agent, { emit: false });
          // An option can choose the model too, as an fx connection does. Reopening the agent on
          // the earlier preference would send that model to the new connection.
          const modelAfter = agent.runtimeInfo?.model;
          if (agent.config.model && modelAfter && modelAfter !== modelBefore) {
            agent.config.model = modelAfter;
          }
        }
        this.storeOptionsPatch({ agent, patch: { ...patch, ...ended } });
        this.updateEffectiveOptions({ agent, sent, reported: ended });
        this.touchUpdatedAt(agent);
        this.emitState(agent);
      }),
    );
  }

  /** The config as the opened session left it: its own difference from the options it was given. */
  private withOpenedOptions(input: {
    config: AgentSessionConfig;
    session: AgentSession;
  }): AgentSessionConfig {
    const { config } = input;
    const opened = input.session.openOptionsPatch;
    if (!opened || Object.keys(opened).length === 0) return config;
    const own = applyProviderOptionsPatch({ options: config.providerOptions, patch: opened });
    return { ...config, providerOptions: Object.keys(own).length > 0 ? own : undefined };
  }

  private storeOptionsPatch(input: { agent: ManagedAgent; patch: ProviderOptionsPatch }): void {
    const { agent } = input;
    const own = applyProviderOptionsPatch({
      options: agent.config.providerOptions,
      patch: input.patch,
    });
    agent.config.providerOptions = Object.keys(own).length > 0 ? own : undefined;
  }

  /**
   * What the running session has: the options it opened with, moved only by what an apply sent
   * it (defaults merged in, `null` where a removal left nothing) and by what the provider reports
   * back. The agent's own stored options keep only the raw patch.
   */
  private updateEffectiveOptions(input: {
    agent: ManagedAgent;
    sent: ProviderOptionsPatch;
    reported: ProviderOptionsPatch;
  }): void {
    input.agent.effectiveOptions = applyProviderOptionsPatch({
      options: input.agent.effectiveOptions,
      patch: { ...input.sent, ...input.reported },
    });
  }

  /**
   * Defaults merge into what the session was given; what it reports it ended up with comes
   * after, so an option it dropped does not come back from a default.
   */
  private openedEffectiveOptions(input: {
    session: AgentSession;
    launchedOptions: ProviderOptions;
  }): ProviderOptions {
    return applyProviderOptionsPatch({
      options: input.launchedOptions,
      patch: input.session.openOptionsPatch ?? {},
    });
  }

  /** The options a client opens with: its own defaults merged under the agent's. */
  private launchOptionsFor(input: {
    client: AgentClient;
    own: ProviderOptions | undefined;
  }): ProviderOptions {
    return input.client.effectiveOptions?.(input.own) ?? input.own ?? {};
  }

  /**
   * What an agent of this provider runs with, given its own options: the defaults under them.
   * Stored records are read through here before they are reopened, so the legacy conversion
   * runs here too; a record converted on open passes through unchanged. A legacy value the
   * conversion cannot read stays as stored: this describes the record, and opening or changing
   * the agent is what rejects the value.
   */
  effectiveOptionsFor(provider: AgentProvider, own: ProviderOptions | undefined): ProviderOptions {
    const client = this.clients.get(provider);
    const converted = this.convertStoredOptions(provider, own);
    return client ? this.launchOptionsFor({ client, own: converted }) : (converted ?? {});
  }

  private convertStoredOptions(
    provider: AgentProvider,
    own: ProviderOptions | undefined,
  ): ProviderOptions | undefined {
    try {
      return this.convertLegacyOptions(provider, own);
    } catch (error) {
      if (error instanceof MalformedLegacyOptionError) return own;
      throw error;
    }
  }

  async setTitle(agentId: string, title: string): Promise<void> {
    const agent = this.requireAgent(agentId);
    const normalizedTitle = title.trim();
    if (!normalizedTitle) {
      return;
    }
    if (
      this.agentsAwaitingInitialSnapshotPersist.has(agent.id) &&
      this.registry &&
      (await this.registry.get(agent.id)) === null
    ) {
      return;
    }
    this.touchUpdatedAt(agent);
    await this.persistSnapshot(agent, { title: normalizedTitle });
    this.emitState(agent, { persist: false });
  }

  /**
   * Receives a provider session title that replaced the prompt the session
   * started with. The workspace naming flow decides whether it becomes the
   * visible name.
   */
  setObservedSessionTitleHandler(
    handler: ((input: { agentId: string; title: string }) => void) | null,
  ): void {
    this.observedSessionTitleHandler = handler;
  }

  async setLabels(agentId: string, labels: Record<string, string>): Promise<void> {
    await this.runLifecycleMutation(agentId, async () => {
      const agent = this.requireAgent(agentId);
      await this.writeLabels(agent.id, labels);
    });
  }

  /** Applies a plugin-metadata patch (null removes a key) and returns the stored result. */
  async setMetadata(
    agentId: string,
    patch: Record<string, JsonValue | null>,
  ): Promise<AgentMetadata> {
    return this.runLifecycleMutation(agentId, async () => {
      const liveAgent = this.agents.get(agentId);
      if (liveAgent) {
        liveAgent.metadata = applyRecordPatch<JsonValue>(liveAgent.metadata, patch);
        this.touchUpdatedAt(liveAgent);
        await this.persistSnapshot(liveAgent);
        this.emitState(liveAgent, { persist: false });
        return liveAgent.metadata;
      }
      const record = await this.writeStoredMetadata(agentId, { metadata: patch });
      if (!record.internal) this.dispatchStoredAgentState(record);
      return record.metadata;
    });
  }

  private async writeLabels(agentId: string, patch: AgentLabelPatch): Promise<WriteLabelsResult> {
    const liveAgent = this.agents.get(agentId);
    if (liveAgent) {
      liveAgent.labels = applyRecordPatch(liveAgent.labels, patch);
      this.touchUpdatedAt(liveAgent);
      await this.persistSnapshot(liveAgent);
      this.emitState(liveAgent, { persist: false });
      const record = this.registry ? await this.registry.get(agentId) : null;
      return { record, live: true };
    }

    const nextRecord = await this.writeStoredMetadata(agentId, { labels: patch });
    return { record: nextRecord, live: false };
  }

  private async writeStoredMetadata(
    agentId: string,
    patch: AgentMetadataPatch,
  ): Promise<StoredAgentRecord> {
    const registry = this.requireRegistry();
    const record = await registry.get(agentId);
    if (!record) {
      throw new Error(`Agent not found: ${agentId}`);
    }

    const nextRecord = {
      ...record,
      ...(patch.title ? { title: patch.title } : {}),
      ...(patch.labels ? { labels: applyRecordPatch(record.labels, patch.labels) } : {}),
      ...(patch.metadata ? { metadata: applyRecordPatch(record.metadata, patch.metadata) } : {}),
      updatedAt: this.nextStoredUpdatedAt(record),
    };
    await registry.upsert(nextRecord);
    return nextRecord;
  }

  async detachAgent(agentId: string): Promise<{
    record: StoredAgentRecord;
    live: boolean;
    previousParentAgentId: string | null;
  }> {
    return this.runLifecycleMutation(agentId, () => this.detachAgentUnlocked(agentId));
  }

  private async detachAgentUnlocked(agentId: string): Promise<{
    record: StoredAgentRecord;
    live: boolean;
    previousParentAgentId: string | null;
  }> {
    const registry = this.requireRegistry();
    const liveAgent = this.agents.get(agentId);
    if (liveAgent) {
      const previousParentAgentId = getParentAgentIdFromLabels(liveAgent.labels);
      if (!previousParentAgentId) {
        await this.persistSnapshot(liveAgent);
        const record = await registry.get(agentId);
        if (!record) {
          throw new Error(`Agent not found in storage after detach: ${agentId}`);
        }
        return { record, live: true, previousParentAgentId: null };
      }

      const { record } = await this.writeLabels(agentId, detachedAgentLabelPatch(liveAgent.labels));
      if (!record) {
        throw new Error(`Agent not found in storage after detach: ${agentId}`);
      }
      return { record, live: true, previousParentAgentId };
    }

    const record = await registry.get(agentId);
    if (!record) {
      throw new Error(`Agent not found: ${agentId}`);
    }
    const previousParentAgentId = getParentAgentIdFromLabels(record.labels);
    if (!previousParentAgentId) {
      return { record, live: false, previousParentAgentId: null };
    }

    const result = await this.writeLabels(agentId, detachedAgentLabelPatch(record.labels));
    if (!result.record) {
      throw new Error(`Agent not found in storage after detach: ${agentId}`);
    }
    return { record: result.record, live: false, previousParentAgentId };
  }

  notifyAgentState(agentId: string): void {
    const agent = this.agents.get(agentId);
    if (!agent || agent.internal) {
      return;
    }
    this.touchUpdatedAt(agent);
    this.emitState(agent);
  }

  async clearAgentAttention(agentId: string): Promise<void> {
    return this.runLifecycleMutation(agentId, () => this.clearAgentAttentionUnlocked(agentId));
  }

  private async clearAgentAttentionUnlocked(agentId: string): Promise<void> {
    const agent = this.agents.get(agentId);
    if (agent) {
      if (agent.attention.requiresAttention) {
        agent.attention = { requiresAttention: false };
        await this.persistSnapshot(agent);
        this.emitState(agent, { persist: false });
      }
      return;
    }

    const registry = this.requireRegistry();
    const record = await registry.get(agentId);
    if (!record || record.internal || record.archivedAt || record.requiresAttention !== true) {
      return;
    }
    const nextRecord: StoredAgentRecord = {
      ...record,
      updatedAt: this.nextStoredUpdatedAt(record),
      requiresAttention: false,
      attentionReason: null,
      attentionTimestamp: null,
    };
    await registry.upsert(nextRecord);
    this.dispatchStoredAgentState(nextRecord);
  }

  async markAgentUnread(agentId: string): Promise<void> {
    const liveAgent = this.agents.get(agentId);
    if (liveAgent) {
      const attentionReason = unreadAttentionReason(liveAgent.lifecycle);
      const hasPendingPermissions = liveAgent.pendingPermissions.size > 0;
      const canMarkUnread =
        attentionReason && !liveAgent.attention.requiresAttention && !hasPendingPermissions;
      if (!canMarkUnread) {
        throw new Error(`Agent is no longer settled and read: ${agentId}`);
      }
      liveAgent.attention = {
        requiresAttention: true,
        attentionReason,
        attentionTimestamp: new Date(),
      };
      await this.persistSnapshot(liveAgent);
      this.emitState(liveAgent, { persist: false });
      return;
    }

    const registry = this.requireRegistry();
    const record = await registry.get(agentId);
    const attentionReason = record?.lastStatus ? unreadAttentionReason(record.lastStatus) : null;
    const canMarkUnread =
      record && !record.internal && !record.archivedAt && !record.requiresAttention;
    if (!canMarkUnread || !attentionReason) {
      throw new Error(`Agent is no longer settled and read: ${agentId}`);
    }
    const updatedAt = this.nextStoredUpdatedAt(record);
    const nextRecord: StoredAgentRecord = {
      ...record,
      updatedAt,
      requiresAttention: true,
      attentionReason,
      attentionTimestamp: updatedAt,
    };
    await registry.upsert(nextRecord);
    this.dispatchStoredAgentState(nextRecord);
  }

  async archiveSnapshot(agentId: string, archivedAt: string): Promise<StoredAgentRecord> {
    return this.runLifecycleMutation(agentId, () =>
      this.archiveSnapshotUnlocked(agentId, archivedAt),
    );
  }

  private async archiveSnapshotUnlocked(
    agentId: string,
    archivedAt: string,
  ): Promise<StoredAgentRecord> {
    const registry = this.requireRegistry();
    // A stored-only archive can have waited behind a persisted resume. Reuse the
    // live archive transition so its newly acquired runtime is closed as well.
    if (this.agents.has(agentId)) {
      await this.archiveAgentUnlocked(agentId, archivedAt);
      const archivedRecord = await registry.get(agentId);
      if (!archivedRecord) throw new Error(`Agent not found: ${agentId}`);
      return archivedRecord;
    }

    const record = await registry.get(agentId);
    if (!record) {
      throw new Error(`Agent not found: ${agentId}`);
    }

    // Archiving is the agent's latest change, as markRecordArchived records it for a loaded agent.
    const nextRecord = await this.persistArchivedRecord(record, {
      archivedAt,
      updatedAt: archivedAt,
    });

    await this.syncNativeArchiveState(record.provider, record.persistence, "archive");

    this.discardRetainedAgentState(agentId);
    if (!nextRecord.internal) this.dispatchStoredAgentState(nextRecord);

    await this.fireAgentArchived(agentId);
    await this.cascadeArchiveChildren(nextRecord);

    return nextRecord;
  }

  async unarchiveSnapshot(
    agentId: string,
    updates?: { workspaceId?: string; labels?: AgentLabelPatch },
  ): Promise<boolean> {
    return this.runLifecycleMutation(agentId, () =>
      this.unarchiveSnapshotUnlocked(agentId, updates),
    );
  }

  private async unarchiveSnapshotUnlocked(
    agentId: string,
    updates?: { workspaceId?: string; labels?: AgentLabelPatch },
  ): Promise<boolean> {
    const registry = this.requireRegistry();
    const record = await registry.get(agentId);
    if (!record || !record.archivedAt) {
      return false;
    }

    // Close and native restore share the lifecycle lane with persisted resume.
    // No new history or interactive runtime can acquire the writer between them.
    if (this.agents.has(agentId)) await this.closeAgentRuntime(agentId);
    await this.syncNativeArchiveState(record.provider, record.persistence, "restore");

    const nextRecord: StoredAgentRecord = {
      ...record,
      ...(updates?.workspaceId ? { workspaceId: updates.workspaceId } : {}),
      ...(updates?.labels ? { labels: applyRecordPatch(record.labels, updates.labels) } : {}),
      archivedAt: null,
      updatedAt: new Date().toISOString(),
    };
    await registry.upsert(nextRecord);

    if (this.getAgent(agentId)) {
      this.notifyAgentState(agentId);
    } else if (!nextRecord.internal) {
      // Same publication archiveSnapshot makes, so a stored-only agent reappears for every client.
      this.dispatchStoredAgentState(nextRecord);
    }
    return true;
  }

  async unarchiveSnapshotByHandle(handle: AgentPersistenceHandle): Promise<void> {
    const registry = this.requireRegistry();
    // Restoring an archived provider session is an explicit recovery operation.
    const records = await registry.listAll();
    const matched = records.find(
      (record) =>
        record.persistence?.provider === handle.provider &&
        record.persistence?.sessionId === handle.sessionId,
    );
    if (!matched) {
      return;
    }

    await this.unarchiveSnapshot(matched.id);
  }

  async updateAgentMetadata(
    agentId: string,
    updates: {
      title?: string;
      labels?: AgentLabelPatch;
    },
  ): Promise<void> {
    await this.runLifecycleMutation(agentId, () =>
      this.updateAgentMetadataUnlocked(agentId, updates),
    );
  }

  private async updateAgentMetadataUnlocked(
    agentId: string,
    updates: {
      title?: string;
      labels?: AgentLabelPatch;
    },
  ): Promise<void> {
    const liveAgent = this.getAgent(agentId);
    if (liveAgent) {
      if (updates.title) {
        await this.setTitle(agentId, updates.title);
      }
      if (updates.labels) {
        await this.writeLabels(agentId, updates.labels);
      }
      return;
    }

    await this.writeStoredMetadata(agentId, updates);
  }

  private async runLifecycleMutation<T>(agentId: string, mutation: () => Promise<T>): Promise<T> {
    // Parent cascade classifies a child inside the same lane used by open-tab
    // label writes, so a received ownership update cannot be overtaken.
    const previous = this.lifecycleMutationTails.get(agentId) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(mutation);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.lifecycleMutationTails.set(agentId, tail);
    void tail.finally(() => {
      if (this.lifecycleMutationTails.get(agentId) === tail) {
        this.lifecycleMutationTails.delete(agentId);
      }
    });
    return result;
  }

  async runAgent(
    agentId: string,
    prompt: AgentPromptInput,
    options?: AgentRunOptions,
  ): Promise<AgentRunResult> {
    const events = this.streamAgent(agentId, prompt, options);
    const timeline: AgentTimelineItem[] = [];
    let finalText = "";
    let usage: AgentUsage | undefined;
    let canceled = false;

    for await (const event of events) {
      if (event.type === "timeline") {
        timeline.push(event.item);
      } else if (event.type === "turn_completed") {
        usage = event.usage;
      } else if (event.type === "turn_failed") {
        throw new Error(this.formatTurnFailedMessage(event));
      } else if (event.type === "turn_canceled") {
        canceled = true;
      }
    }

    finalText = this.getLastAssistantMessageFromTimeline(timeline) ?? "";

    const agent = this.requireAgent(agentId);
    const sessionId = agent.persistence?.sessionId;
    if (!sessionId) {
      throw new Error(`Agent ${agentId} has no persistence.sessionId after run completed`);
    }
    return {
      sessionId,
      finalText,
      usage,
      timeline,
      canceled,
    };
  }

  /**
   * Daemon-level `/goal`, provider-agnostic by design: the objective lives on
   * the agent record and is re-sent as a context preamble with each turn.
   *
   * `/goal <objective>` returns a rewritten prompt so the turn starts
   * immediately; control subcommands return null and are claimed by
   * `tryRunOutOfBand` without interrupting a running turn.
   */
  /**
   * Prepends the active workflow instruction to a provider-facing prompt.
   * Returns null for the default Agent workflow, which contributes nothing.
   */
  planWorkflowTurn(agentId: string, prompt: AgentPromptInput): AgentPromptInput | null {
    const agent = this.agents.get(agentId);
    if (!agent) return null;
    // Agent-to-agent envelopes and slash commands must reach the provider
    // untouched; wrapping them would break their parsers.
    if (typeof prompt === "string") {
      if (parseAgentMessage(prompt)) return null;
      if (prompt.trimStart().startsWith("/")) return null;
    }
    const fragment = composeWorkflowPrompt(agent.config.workflowModeId, {
      agentId,
      cwd: agent.cwd,
      debugEndpoint: this.debugIngestBaseUrl ? `${this.debugIngestBaseUrl}/${agentId}` : undefined,
      debugLogPath: this.debugLogPathFor(agentId),
      debugSessionId: agentId,
      taskTargetLabel: agent.labels[MULTITASK_TASK_TARGET_LABEL],
    });
    const handoff = this.pendingWorkflowHandoff.get(agentId);
    if (handoff) this.pendingWorkflowHandoff.delete(agentId);
    const notice = [handoff, fragment].filter((part) => part && part.length > 0).join("\n\n");
    if (!notice) return null;
    return prependWorkflowInstruction(prompt, notice);
  }

  /**
   * Prepends Cursor project rules for one Cursor ACP turn.
   * Returns null when this turn has nothing new to send.
   */
  planCursorRulesTurn(agentId: string, prompt: AgentPromptInput): AgentPromptInput | null {
    const agent = this.agents.get(agentId);
    if (!agent || agent.internal || agent.provider !== "cursor") return null;
    if (typeof prompt === "string") {
      if (parseAgentMessage(prompt)) return null;
      if (prompt.trimStart().startsWith("/")) return null;
    }
    const visited = this.timelineStore.has(agentId)
      ? cursorRuleVisitedPaths(this.timelineStore.getItems(agentId))
      : [];
    const delivered = this.cursorRulesDelivered.get(agentId) ?? new Set<string>();
    const addition = cursorRulesAddition(agent.cwd, visited, delivered);
    if (!addition.block) return null;
    const next = new Set(delivered);
    for (const path of addition.paths) next.add(path);
    this.cursorRulesDelivered.set(agentId, next);
    return prependCursorRules(prompt, addition.block);
  }

  async planGoalTurn(agentId: string, prompt: AgentPromptInput): Promise<GoalTurnPlan | null> {
    if (typeof prompt !== "string") return null;
    const command = parseGoalCommand(prompt);
    if (command?.kind === "set") {
      const agent = this.requireSessionAgent(agentId);
      const rewriteConfigured = Boolean(this.rewriteGoalObjective);
      const rewritten = await this.rewriteGoalObjectiveFor(agent, command.objective);
      const goal = this.writeAgentGoal(agent, {
        objective: rewritten ?? command.objective,
        status: "active",
      });
      if (rewriteConfigured && !rewritten) {
        void this.appendTimelineItem(agentId, {
          type: "notification",
          level: "warning",
          message: formatGoalRewriteFallback(),
        });
      }
      this.goalAutoContinueCounts.set(agentId, 0);
      this.cancelGoalContinuationTimer(agentId);
      return { prompt: buildGoalStartPrompt(goal), submittedPromptText: prompt };
    }
    if (command) return null;
    const agent = this.agents.get(agentId);
    if (!agent?.goal) return null;
    // Agent-to-agent envelopes must reach the provider untouched.
    if (parseAgentMessage(prompt)) return null;
    const plan = planGoalPrompt({ prompt, goal: agent.goal, startedGoal: null });
    // A real user message arrived: the auto-continuation count starts over.
    if (plan) this.goalAutoContinueCounts.delete(agentId);
    return plan;
  }

  /**
   * A skill typed mid sentence is hoisted to the front of the prompt because
   * providers only parse a slash command as the first token. The original text is
   * kept for the timeline, exactly like `/goal`.
   */
  async planSkillTurn(agentId: string, prompt: AgentPromptInput): Promise<SkillTurnPlan | null> {
    if (typeof prompt !== "string") return null;
    // Envelopes and prompts that already start with a slash command reach the
    // provider untouched; reordering either would break their parser.
    if (parseAgentMessage(prompt)) return null;
    if (prompt.trimStart().startsWith("/")) return null;
    // `/goal` is a daemon command, including mid-sentence. Listing skills first
    // waits on the provider command inventory, and hoisting `goal` would run
    // the provider's own skill.
    if (parseGoalCommand(prompt)) return null;
    const agent = this.agents.get(agentId);
    if (!agent) return null;
    const skillNames = await this.readSkillNames(agent);
    if (skillNames.length === 0) return null;
    return planSkillPrompt({ prompt, skillNames });
  }

  private async readSkillNames(agent: ActiveManagedAgent): Promise<string[]> {
    const session = agent.session;
    if (!session.listCommands) return [];
    const now = Date.now();
    const cached = this.skillNamesBySession.get(session);
    if (cached && now - cached.readAt < SKILL_NAMES_TTL_MS) return cached.names;
    try {
      const commands = await session.listCommands();
      const names: string[] = [];
      for (const command of commands) {
        if (command.kind !== "skill") continue;
        const name = command.name.trim().replace(/^\//, "");
        if (name.length === 0 || name === GOAL_COMMAND_NAME) continue;
        names.push(name);
      }
      this.skillNamesBySession.set(session, { names, readAt: now });
      return names;
    } catch (error) {
      // A provider that cannot list commands must never block the turn.
      this.logger.debug({ err: error, agentId: agent.id }, "agent.skill.list_commands_failed");
      return [];
    }
  }

  private async rewriteGoalObjectiveFor(
    agent: ActiveManagedAgent,
    objective: string,
  ): Promise<string | null> {
    if (!this.rewriteGoalObjective) {
      return null;
    }
    const controller = new AbortController();
    const rewrite = this.rewriteGoalObjective({
      objective,
      cwd: agent.cwd,
      manager: this,
      signal: controller.signal,
    });
    // The timeout rejects this wait. The rewrite keeps running until it sees
    // the abort, so a later rejection must not surface as unhandled.
    void rewrite.catch(() => undefined);
    try {
      const next = await withTimeout(
        rewrite,
        GOAL_OBJECTIVE_REWRITE_TIMEOUT_MS,
        GOAL_OBJECTIVE_REWRITE_TIMEOUT_MESSAGE,
      );
      return next?.trim() ? next.trim() : null;
    } catch (error) {
      const timedOut =
        error instanceof Error && error.message === GOAL_OBJECTIVE_REWRITE_TIMEOUT_MESSAGE;
      if (timedOut) controller.abort();
      this.logger.warn(
        { err: error, agentId: agent.id },
        timedOut ? "goal.objective.rewrite_timed_out" : "goal.objective.rewrite_threw",
      );
      return null;
    }
  }

  private writeAgentGoal(
    agent: ActiveManagedAgent,
    input: { objective: string; status: AgentGoal["status"] },
  ): AgentGoal {
    const now = new Date().toISOString();
    const goal: AgentGoal = {
      objective: input.objective,
      status: input.status,
      createdAt: agent.goal?.createdAt ?? now,
      updatedAt: now,
    };
    agent.goal = goal;
    this.touchUpdatedAt(agent);
    this.emitState(agent);
    return goal;
  }

  private clearAgentGoal(agent: ActiveManagedAgent): void {
    if (!agent.goal) return;
    agent.goal = undefined;
    this.goalAutoContinueCounts.delete(agent.id);
    this.cancelGoalContinuationTimer(agent.id);
    this.suppressFinishedAttention.delete(agent.id);
    this.touchUpdatedAt(agent);
    this.emitState(agent);
  }

  /**
   * Marks the chat as needing attention for a goal transition and notifies
   * clients. Setting attention first makes the existing idle-edge check skip a
   * second "finished" notification for the turn that just ended.
   */
  private markGoalAttention(
    agent: ActiveManagedAgent,
    reason: "goal-paused" | "goal-complete",
  ): void {
    agent.attention = {
      requiresAttention: true,
      attentionReason: reason,
      attentionTimestamp: new Date(),
    };
    this.touchUpdatedAt(agent);
    this.emitState(agent);
    if (agent.notifyUser !== false) this.broadcastAgentAttention(agent, reason);
  }

  /**
   * Pauses this chat's goal, optionally recording why. Used by `/goal pause` and
   * by the `pause_goal` tool when the agent cannot make progress without the
   * user. Returns false when no active goal exists.
   */
  pauseAgentGoal(agentId: string, reason?: string): boolean {
    const agent = this.requireSessionAgent(agentId);
    const goal = agent.goal;
    if (!goal || goal.status !== "active") {
      return false;
    }
    this.cancelGoalContinuationTimer(agentId);
    this.goalAutoContinueCounts.delete(agentId);
    const paused = this.writeAgentGoal(agent, { objective: goal.objective, status: "paused" });
    const note = reason?.trim()
      ? `${formatGoalPaused(paused)}\nReason: ${reason.trim()}`
      : formatGoalPaused(paused);
    void this.appendTimelineItem(agentId, {
      type: "notification",
      level: "info",
      message: note,
    });
    this.markGoalAttention(agent, "goal-paused");
    return true;
  }

  /**
   * Goal auto-continuation: when a foreground turn completes while the goal is
   * still active, start another continuation turn so the agent keeps working
   * toward the objective (the provider would otherwise stop at "next turn").
   * The model is asked to end its final message with the goal-complete
   * marker, which clears the goal and stops the loop. Interrupted, failed, and
   * replaced turns never auto-continue, and the count is capped to bound a
   * goal that never terminates.
   */
  private static readonly MAX_GOAL_AUTO_CONTINUATIONS = 50;
  private static readonly GOAL_CONTINUATION_DELAY_MS = 1_500;

  /**
   * A completed turn is the goal watcher's cue to continue. A provider that
   * cannot run (billing, auth, credits) answers every continuation with the
   * same failure, so pause instead of burning through the continuation cap and
   * painting one error card per attempt.
   */
  private async afterCompletedForegroundTurn(agent: ActiveManagedAgent): Promise<void> {
    const goal = agent.goal;
    if (!goal || goal.status !== "active") return;
    let lastText: string | null = null;
    try {
      lastText = await this.getLastAssistantMessage(agent.id);
    } catch (error) {
      this.logger.warn(
        { err: error, agentId: agent.id },
        "agent.manager.goal.continuation_read_failed",
      );
    }
    const failure = lastText ? readProviderErrorText(lastText) : null;
    if (failure) {
      this.pauseAgentGoal(agent.id, `Provider could not run: ${failure}`);
      return;
    }
    // Completion still waits for the continuation pass, which is where the
    // marker is cleared. A pause marker stops the watcher before that turn.
    const agentPausedItself =
      lastText !== null && isGoalPauseText(lastText) && !isGoalCompleteText(lastText);
    if (agentPausedItself) {
      this.pauseAgentGoal(agent.id);
      return;
    }
    const current = this.agents.get(agent.id);
    if (!current) return;
    this.scheduleGoalContinuation(current);
  }

  private scheduleGoalContinuation(agent: ActiveManagedAgent): void {
    const goal = agent.goal;
    if (!goal || goal.status !== "active") return;
    const agentId = agent.id;
    if (this.goalContinuationTimers.has(agentId) || this.goalContinuationInFlight.has(agentId)) {
      return;
    }
    const previousCount = this.goalAutoContinueCounts.get(agentId) ?? 0;
    if (previousCount >= AgentManager.MAX_GOAL_AUTO_CONTINUATIONS) {
      this.goalAutoContinueCounts.delete(agentId);
      const currentGoal = agent.goal;
      if (currentGoal?.status === "active") {
        this.writeAgentGoal(agent, { objective: currentGoal.objective, status: "paused" });
      }
      void this.appendTimelineItem(agentId, {
        type: "notification",
        level: "warning",
        message: formatGoalContinuationLimit(AgentManager.MAX_GOAL_AUTO_CONTINUATIONS),
      });
      this.markGoalAttention(agent, "goal-paused");
      return;
    }
    // A run that has not settled yet, or a turn that is still open, used to
    // return here and leave the goal idle until the next user message.
    this.armGoalContinuationTimer(agentId, goal);
  }

  private armGoalContinuationTimer(agentId: string, goal: AgentGoal): void {
    if (this.goalContinuationTimers.has(agentId) || this.goalContinuationInFlight.has(agentId)) {
      return;
    }
    const epoch = this.goalContinuationEpoch.get(agentId) ?? 0;
    const timer = setTimeout(() => {
      this.goalContinuationTimers.delete(agentId);
      if ((this.goalContinuationEpoch.get(agentId) ?? 0) !== epoch) return;
      void this.fireGoalContinuation(agentId, goal);
    }, AgentManager.GOAL_CONTINUATION_DELAY_MS);
    timer.unref?.();
    this.goalContinuationTimers.set(agentId, timer);
  }

  private cancelGoalContinuationTimer(agentId: string): void {
    const timer = this.goalContinuationTimers.get(agentId);
    if (timer) {
      clearTimeout(timer);
      this.goalContinuationTimers.delete(agentId);
    }
    this.goalContinuationEpoch.set(agentId, (this.goalContinuationEpoch.get(agentId) ?? 0) + 1);
  }

  private goalContinuationWasCancelled(agentId: string, epoch: number): boolean {
    return (this.goalContinuationEpoch.get(agentId) ?? 0) !== epoch;
  }

  private deferGoalContinuation(agentId: string, goal: AgentGoal, epoch: number): void {
    if (this.goalContinuationWasCancelled(agentId, epoch)) return;
    this.armGoalContinuationTimer(agentId, goal);
  }

  private async fireGoalContinuation(agentId: string, scheduledGoal: AgentGoal): Promise<void> {
    const epoch = this.goalContinuationEpoch.get(agentId) ?? 0;
    const agent = this.agents.get(agentId);
    if (!agent) return;
    // The goal may have been set, paused, or cleared between scheduling and firing.
    const goal = agent.goal ?? scheduledGoal;
    if (goal.status !== "active") return;
    if (this.goalContinuationWasCancelled(agentId, epoch)) return;
    if (this.shouldDeferGoalContinuation(agent)) {
      this.deferGoalContinuation(agentId, goal, epoch);
      return;
    }
    let lastAssistantText: string | null = null;
    try {
      lastAssistantText = await this.getLastAssistantMessage(agentId);
    } catch (error) {
      this.logger.warn({ err: error, agentId }, "agent.manager.goal.continuation_read_failed");
    }
    if (this.goalContinuationWasCancelled(agentId, epoch)) return;
    const current = this.agents.get(agentId);
    if (!current || current.goal?.status !== "active") return;
    if (this.shouldDeferGoalContinuation(current)) {
      this.deferGoalContinuation(agentId, current.goal, epoch);
      return;
    }
    if (await this.finishGoalIfMarked(current, goal, lastAssistantText)) return;
    // The turn-end read can miss a marker that lands in the timeline a moment
    // later. Pause here too so that miss does not start another model turn.
    if (this.pauseGoalIfMarked(current, lastAssistantText)) return;
    const retryWhenIdle = await this.runGoalContinuation(agentId, goal);
    if (retryWhenIdle) this.deferGoalContinuation(agentId, goal, epoch);
  }

  private async finishGoalIfMarked(
    agent: ActiveManagedAgent,
    goal: AgentGoal,
    lastAssistantText: string | null,
  ): Promise<boolean> {
    if (!lastAssistantText || !isGoalCompleteText(lastAssistantText)) return false;
    this.clearAgentGoal(agent);
    this.goalAutoContinueCounts.delete(agent.id);
    await this.appendTimelineItem(agent.id, {
      type: "notification",
      level: "info",
      message: formatGoalComplete(goal),
    });
    this.markGoalAttention(agent, "goal-complete");
    return true;
  }

  private pauseGoalIfMarked(agent: ActiveManagedAgent, lastAssistantText: string | null): boolean {
    if (!lastAssistantText || !isGoalPauseText(lastAssistantText)) return false;
    if (isGoalCompleteText(lastAssistantText)) return false;
    this.pauseAgentGoal(agent.id);
    return true;
  }

  /** Starts the continuation turn. Returns true when a busy agent should be retried. */
  private async runGoalContinuation(agentId: string, goal: AgentGoal): Promise<boolean> {
    this.goalContinuationInFlight.add(agentId);
    this.goalAutoContinueCounts.set(agentId, (this.goalAutoContinueCounts.get(agentId) ?? 0) + 1);
    let retryWhenIdle = false;
    try {
      await startAgentRun(this, agentId, buildGoalAutoContinuationPrompt(goal), this.logger);
    } catch (error) {
      this.logger.warn(
        {
          agentId,
          error: error instanceof Error ? error.message : String(error),
        },
        "agent.manager.goal.continuation_failed",
      );
      // A busy agent rejected the turn before it started. That attempt did not
      // run, so it must not spend the continuation cap, and the goal stays armed.
      if (isGoalContinuationBusy(error)) {
        const spent = this.goalAutoContinueCounts.get(agentId) ?? 1;
        this.goalAutoContinueCounts.set(agentId, Math.max(0, spent - 1));
        retryWhenIdle = true;
      }
    } finally {
      this.goalContinuationInFlight.delete(agentId);
    }
    return retryWhenIdle;
  }

  private shouldDeferGoalContinuation(agent: ActiveManagedAgent): boolean {
    return (
      agent.lifecycle !== "idle" ||
      agent.pendingReplacement ||
      this.goalContinuationInFlight.has(agent.id) ||
      this.hasInFlightRun(agent.id)
    );
  }

  private buildGoalOutOfBandHandler(
    agent: ActiveManagedAgent,
    prompt: AgentPromptInput,
  ): { run(context: { emit: (event: AgentStreamEvent) => void }): Promise<void> } | null {
    if (typeof prompt !== "string") return null;
    const command = parseGoalCommand(prompt);
    if (!command || command.kind === "set") return null;
    return {
      run: async ({ emit }) => {
        let text: string;
        switch (command.kind) {
          case "status":
            text = formatGoalStatus(agent.goal);
            break;
          case "pause": {
            const paused = agent.goal ? this.pauseAgentGoal(agent.id) : false;
            text =
              paused && agent.goal ? formatGoalPaused(agent.goal) : formatGoalStatus(undefined);
            break;
          }
          case "resume": {
            const goal = agent.goal;
            if (goal) {
              const resumed = this.writeAgentGoal(agent, {
                objective: goal.objective,
                status: "active",
              });
              text = formatGoalResumed(resumed);
              // Resuming a stopped chat must restart the watcher. Without a turn
              // completing there is nothing to trigger auto-continuation, so
              // schedule one immediately once this out-of-band command settles.
              this.scheduleGoalContinuation(agent);
            } else {
              text = formatGoalStatus(undefined);
            }
            break;
          }
          case "clear":
            text = agent.goal ? formatGoalCleared() : formatGoalStatus(undefined);
            this.clearAgentGoal(agent);
            break;
        }
        emit({
          type: "timeline",
          provider: agent.provider,
          item: { type: "notification", level: "info", message: text },
        });
      },
    };
  }

  /**
   * Try to run a prompt out-of-band â€” i.e. without allocating a foreground turn
   * and without canceling any active turn. Returns true when the session
   * accepted the prompt as a side-effect command (e.g. /goal pause). Events
   * emitted by the handler flow through dispatchStream so they persist and
   * broadcast like normal timeline events.
   */
  async tryRunOutOfBand(
    agentId: string,
    prompt: AgentPromptInput,
    options?: AgentRunOptions,
    onAccepted?: () => void,
  ): Promise<boolean> {
    if (this.collectingRuntimes.has(agentId) || !this.agents.has(agentId)) {
      await this.waitForAgentClose(agentId);
      await ensureAgentLoaded(agentId, {
        agentManager: this,
        agentStorage: this.requireRegistry(),
        logger: this.logger,
      });
    }
    const agent = await this.ensureInteractiveSession(agentId);
    // Providers parse slash commands from the raw text, so a command another agent sent
    // must reach them without its sender envelope.
    const agentMessage = typeof prompt === "string" ? parseAgentMessage(prompt) : null;
    const commandText = agentMessage?.source ? agentMessage.text : prompt;
    // `/goal` is daemon-level so it behaves identically on every harness.
    const handler =
      this.buildGoalOutOfBandHandler(agent, commandText) ??
      agent.session.tryHandleOutOfBand?.(commandText);
    if (!handler) {
      return false;
    }
    onAccepted?.();
    this.touchUpdatedAt(agent);
    if (options?.clientMessageId) {
      this.recordSubmittedPrompt(agent, prompt, options.clientMessageId, "accepted");
      this.emitState(agent);
    }
    const dispatch = (event: AgentStreamEvent): void => {
      // Persist timeline items so they show up in fetchAgentTimeline; broadcast
      // for live subscribers. Other event types are broadcast only.
      if (event.type === "timeline") {
        this.touchUpdatedAt(agent);
        const row = this.recordTimeline(agent.id, event.item);
        this.dispatchStream(agent.id, event, {
          seq: row.seq,
          epoch: this.timelineStore.getEpoch(agent.id),
          timestamp: row.timestamp,
        });
        return;
      }
      this.dispatchStream(agent.id, event, { timestamp: new Date().toISOString() });
    };
    void this.runForegroundMutation(agentId, async () => {
      try {
        await handler.run({ emit: dispatch });
      } catch (error) {
        const text = error instanceof Error ? error.message : "Out-of-band command failed";
        dispatch({
          type: "timeline",
          provider: agent.provider,
          item: { type: "assistant_message", text: `[Error] ${text}` },
        });
      }
    });
    return true;
  }

  async appendTimelineItem(
    agentId: string,
    item: AgentTimelineItem,
  ): Promise<{ seq: number; epoch: string }> {
    const agent = this.requireAgent(agentId);
    item = limitAgentTimelineItemContent(item);
    this.touchUpdatedAt(agent);
    const row = this.recordTimeline(agentId, item);
    this.dispatchStream(
      agentId,
      {
        type: "timeline",
        item,
        provider: agent.provider,
      },
      {
        seq: row.seq,
        epoch: this.timelineStore.getEpoch(agentId),
        timestamp: row.timestamp,
      },
    );
    await this.persistSnapshot(agent);
    return { seq: row.seq, epoch: this.timelineStore.getEpoch(agentId) };
  }

  async emitLiveTimelineItem(agentId: string, item: AgentTimelineItem): Promise<void> {
    const agent = this.requireAgent(agentId);
    this.touchUpdatedAt(agent);
    this.dispatchStream(agentId, {
      type: "timeline",
      item,
      provider: agent.provider,
    });
  }

  private async startPendingForegroundTurn(params: {
    agent: ActiveManagedAgent;
    agentId: string;
    pendingRun: PendingForegroundRun;
    prompt: AgentPromptInput;
    options?: AgentRunOptions;
    promptStart?: ForegroundPromptStart;
  }): Promise<string | null> {
    const { agent, agentId, pendingRun, prompt, options, promptStart } = params;
    if (promptStart?.admit?.() === false) {
      this.runs.settleForegroundRun(agentId, pendingRun.token);
      return null;
    }
    const blocked = await this.blockObservedPromptIfHooked(agent, prompt, options);
    if (blocked) {
      const error = new SessionHookBlockedError(blocked);
      if (pendingRun.settled) {
        throw error;
      }
      this.runs.settleForegroundStart(pendingRun, { status: "failed", error: blocked });
      try {
        if (options?.clientMessageId) {
          this.recordSubmittedPrompt(agent, prompt, options.clientMessageId, "rejected", {
            messageId: options.clientMessageId,
            text: options.submittedPromptText,
          });
        }
        await this.handleStreamEvent(agent, {
          type: "turn_failed",
          provider: agent.provider,
          error: blocked,
          code: "session_hook_blocked",
        });
        this.finalizeForegroundTurn(agent);
      } finally {
        this.runs.settleForegroundRun(agentId, pendingRun.token);
      }
      throw error;
    }
    try {
      // A ported chat's provider session starts empty, so its first turn carries
      // the conversation's images. Hooks and the submitted-prompt echo keep
      // observing the prompt the caller actually sent.
      const providerPrompt = promptWithPortedImages(agent, prompt);
      const result = await agent.session.startTurn(providerPrompt, options);
      if (pendingRun.settled) {
        throw new Error(`Agent ${agentId} run was canceled before its turn started`);
      }
      this.stripTrailingSystemError(agent);
      return result.turnId;
    } catch (error) {
      return await this.rejectUnstartedForegroundTurn({
        agent,
        agentId,
        pendingRun,
        prompt,
        options,
        error,
      });
    }
  }

  /** A startTurn rejection. A turn the provider still owns stays queued instead of failing. */
  private async rejectUnstartedForegroundTurn(params: {
    agent: ActiveManagedAgent;
    agentId: string;
    pendingRun: PendingForegroundRun;
    prompt: AgentPromptInput;
    options?: AgentRunOptions;
    error: unknown;
  }): Promise<null> {
    const { agent, agentId, pendingRun, prompt, options, error } = params;
    if (error instanceof AgentTurnStartCanceledError) {
      if (!pendingRun.settled) {
        if (options?.clientMessageId) {
          this.recordSubmittedPrompt(agent, prompt, options.clientMessageId, "rejected", {
            messageId: options.clientMessageId,
            text: options.submittedPromptText,
          });
        }
        await this.handleStreamEvent(agent, {
          type: "turn_canceled",
          provider: agent.provider,
          reason: "interrupted",
        });
        this.finalizeForegroundTurn(agent);
        this.runs.settleForegroundRun(agentId, pendingRun.token);
      }
      return null;
    }
    if (pendingRun.settled) {
      throw error;
    }
    if (isStaleProviderSessionError(error)) {
      this.runs.settleForegroundStart(pendingRun, {
        status: "failed",
        error: error.message,
        stale: true,
      });
      agent.pendingReplacement = false;
      if (!agent.activeForegroundTurnId) agent.lifecycle = "idle";
      this.runs.settleForegroundRun(agentId, pendingRun.token);
      throw error;
    }
    if (error instanceof Error && isForegroundTurnAlreadyActiveError(error)) {
      // The provider still owns the previous turn. A turn_failed card would
      // drop the prompt; the sender keeps it queued and retries when the turn is free.
      const errorMsg = error.message;
      this.runs.settleForegroundStart(pendingRun, { status: "failed", error: errorMsg });
      agent.pendingReplacement = false;
      this.runs.settleForegroundRun(agentId, pendingRun.token);
      throw new AgentTurnBusyError(errorMsg);
    }
    agent.pendingReplacement = false;
    const errorMsg = error instanceof Error ? error.message : "Failed to start turn";
    this.runs.settleForegroundStart(pendingRun, { status: "failed", error: errorMsg });
    try {
      // A terminal rejection belongs after the submitted prompt even though no provider turn exists.
      if (options?.clientMessageId) {
        this.recordSubmittedPrompt(agent, prompt, options.clientMessageId, "rejected", {
          messageId: options.clientMessageId,
          text: options.submittedPromptText,
        });
      }
      await this.handleStreamEvent(agent, {
        type: "turn_failed",
        provider: agent.provider,
        error: errorMsg,
      });
      this.finalizeForegroundTurn(agent);
    } finally {
      // A steer waiting on this start is released only once the run is cleared.
      this.runs.settleForegroundRun(agentId, pendingRun.token);
    }
    throw error;
  }

  private async ensureInteractiveSession(agentId: string): Promise<ActiveManagedAgent> {
    const agent = this.requireSessionAgent(agentId);
    if (this.historySessions.has(agent.session)) {
      await this.runLifecycleMutation(agentId, () =>
        this.ensureInteractiveSessionUnlocked(agentId),
      );
    }
    return this.requireSessionAgent(agentId);
  }

  /** Inside the agent's lane: a history session is upgraded before anything is applied to it. */
  private async ensureInteractiveSessionUnlocked(agentId: string): Promise<ActiveManagedAgent> {
    const agent = this.requireSessionAgent(agentId);
    if (this.historySessions.has(agent.session)) {
      const record = await this.registry?.get(agentId);
      if (record?.archivedAt) throw new Error(`Agent is archived: ${agentId}`);
      // Reload validates the directory before releasing readable history.
      await this.trackAgentRegistrationOperation(this.reloadAgentSessionInternal(agentId));
    }
    return this.requireSessionAgent(agentId);
  }

  /** Inside the agent's lane: transparently reopens a retired plugin session before applying config. */
  private async withLiveInteractiveSessionUnlocked<T>(
    agentId: string,
    operation: (agent: ActiveManagedAgent) => Promise<T>,
  ): Promise<T> {
    const pendingCancellation = this.pendingCancellations.get(agentId);
    if (pendingCancellation) {
      await this.waitWithTimeout({
        operation: pendingCancellation.then(
          () => undefined,
          () => undefined,
        ),
        timeoutMs: this.rescueTimeouts.interruptSessionMs,
      });
    }
    const agent = await this.ensureInteractiveSessionUnlocked(agentId);
    try {
      return await operation(agent);
    } catch (error) {
      if (!isStaleProviderSessionError(error)) throw error;
      await this.runs.getPendingRun(agentId)?.settledPromise.catch(() => undefined);
      if (this.hasInFlightRun(agentId)) throw error;
      await this.trackAgentRegistrationOperation(this.reloadAgentSessionInternal(agentId));
      return await operation(this.requireSessionAgent(agentId));
    }
  }

  private async *streamAfterHistoryLoad(
    agentId: string,
    prompt: AgentPromptInput,
    options?: AgentRunOptions,
    promptStart?: ForegroundPromptStart,
  ): AsyncGenerator<AgentStreamEvent> {
    await this.ensureInteractiveSession(agentId);
    yield* this.streamAgent(agentId, prompt, options, promptStart);
  }

  private async *streamAfterRuntimeCollection(
    agentId: string,
    prompt: AgentPromptInput,
    options?: AgentRunOptions,
    promptStart?: ForegroundPromptStart,
  ): AsyncGenerator<AgentStreamEvent> {
    await this.waitForAgentClose(agentId);
    await ensureAgentLoaded(agentId, {
      agentManager: this,
      agentStorage: this.requireRegistry(),
      logger: this.logger,
    });
    yield* this.streamAgent(agentId, prompt, options, promptStart);
  }

  streamAgent(
    agentId: string,
    prompt: AgentPromptInput,
    options?: AgentRunOptions,
    promptStart?: ForegroundPromptStart,
  ): AsyncGenerator<AgentStreamEvent> {
    if (this.collectingRuntimes.has(agentId) || (!this.agents.has(agentId) && this.registry))
      return this.streamAfterRuntimeCollection(agentId, prompt, options, promptStart);
    const existingAgent = this.requireSessionAgent(agentId);
    if (this.historySessions.has(existingAgent.session))
      return this.streamAfterHistoryLoad(agentId, prompt, options, promptStart);
    this.logger.trace(
      {
        agentId,
        provider: existingAgent.provider,
        sessionId: existingAgent.persistence?.sessionId ?? undefined,
        turnId: existingAgent.activeForegroundTurnId ?? undefined,
        lifecycle: existingAgent.lifecycle,
        activeForegroundTurnId: existingAgent.activeForegroundTurnId,
        hasTrackedRun: this.runs.hasRun(agentId),
        promptType: typeof prompt === "string" ? "string" : "structured",
        hasRunOptions: Boolean(options),
      },
      "agent.manager.stream.request",
    );
    if (existingAgent.activeForegroundTurnId || this.runs.hasRun(agentId)) {
      this.logger.trace(
        {
          agentId,
          provider: existingAgent.provider,
          sessionId: existingAgent.persistence?.sessionId ?? undefined,
          turnId: existingAgent.activeForegroundTurnId ?? undefined,
          lifecycle: existingAgent.lifecycle,
          hasTrackedRun: this.runs.hasRun(agentId),
        },
        "agent.manager.stream.reject",
      );
      throw new Error(`Agent ${agentId} already has an active run`);
    }

    const agent = existingAgent;
    const isReplacement = agent.pendingReplacement;
    agent.lastError = undefined;

    const pendingRun = this.runs.createPendingRun(agentId);
    promptStart?.bind(pendingRun);

    const streamForwarder = async function* streamForwarder(this: AgentManager) {
      let turnId: string | null;
      let turnStream: ReturnType<AgentRunState["createTurnStream"]> | null = null;
      turnId = await this.startPendingForegroundTurn({
        agent,
        agentId,
        pendingRun,
        prompt,
        options,
        promptStart,
      });
      if (turnId === null) {
        const canceledEvent: AgentStreamEvent = {
          type: "turn_canceled",
          provider: agent.provider,
          reason: "interrupted",
        };
        yield canceledEvent;
        return;
      }
      // The turn the provider accepted carried the ported images (when any were
      // pending), so they must not ride a later prompt. A turn that never
      // started leaves the flag set for the next dispatch.
      if (agent.pendingPortedImages) {
        agent.pendingPortedImages = false;
      }

      if (isReplacement) {
        agent.pendingReplacement = false;
      }
      const turnStartedAt = new Date();
      this.runs.settleForegroundStart(pendingRun, { status: "started", turnId });
      agent.activeForegroundTurnId = turnId;
      this.openActiveTurn(agent, turnId, turnStartedAt);
      agent.attention = { requiresAttention: false };
      agent.lifecycle = "running";
      this.touchUpdatedAt(agent);
      // AgentManager owns the accepted-turn boundary. Publish liveness before the canonical
      // prompt so clients can retire optimistic activity without painting an idle frame.
      // The provider's duplicate start for this turn is suppressed at the ingestion boundary.
      this.dispatchStream(
        agent.id,
        { type: "turn_started", provider: agent.provider, turnId },
        { timestamp: turnStartedAt.toISOString() },
      );
      const stagedSubmittedPromptEcho = options?.clientMessageId
        ? pendingRun.stagedEvents.find(
            (event): event is Extract<AgentStreamEvent, { type: "timeline" }> =>
              event.type === "timeline" &&
              event.item.type === "user_message" &&
              event.item.clientMessageId === options.clientMessageId,
          )
        : undefined;
      if (options?.clientMessageId) {
        this.recordSubmittedPrompt(agent, prompt, options.clientMessageId, "accepted", {
          messageId: options.clientMessageId,
          text: options.submittedPromptText,
          turnId,
          providerMessageId:
            stagedSubmittedPromptEcho?.item.type === "user_message"
              ? stagedSubmittedPromptEcho.item.messageId
              : undefined,
        });
      }
      for (const stagedEvent of pendingRun.stagedEvents.splice(0)) {
        const isAcceptedTurnStart =
          stagedEvent.type === "turn_started" && getAgentStreamEventTurnId(stagedEvent) === turnId;
        if (isAcceptedTurnStart || stagedEvent === stagedSubmittedPromptEcho) {
          continue;
        }
        this.enqueueSessionEvent(agent.id, stagedEvent);
      }
      this.emitState(agent);
      this.logger.trace(
        {
          agentId,
          provider: agent.provider,
          sessionId: agent.persistence?.sessionId ?? undefined,
          turnId,
          lifecycle: agent.lifecycle,
          activeForegroundTurnId: agent.activeForegroundTurnId,
        },
        "agent.manager.stream.start",
      );

      turnStream = this.runs.createTurnStream(turnId);
      this.runs.addWaiter(agent, turnStream.waiter);

      try {
        const acceptedTurnStartedEvent: AgentStreamEvent = {
          type: "turn_started",
          provider: agent.provider,
          turnId,
        };
        yield acceptedTurnStartedEvent;
        for await (const event of turnStream.events(isTurnTerminalEvent)) {
          yield event;
        }
      } finally {
        if (turnStream) {
          this.runs.deleteWaiter(agent, turnStream.waiter);
        }
        this.runs.settleForegroundRun(agentId, pendingRun.token);
        if (!agent.activeForegroundTurnId) {
          await this.refreshRuntimeInfo(agent);
        }
      }
    }.call(this);

    return streamForwarder;
  }

  private finalizeForegroundTurn(agent: ActiveManagedAgent, turnId?: string): void {
    const mutableAgent = agent;
    if (turnId) {
      this.runs.rememberFinalizedTurn(mutableAgent, turnId);
    }
    mutableAgent.activeForegroundTurnId = null;
    this.applyActiveTurnTerminal(mutableAgent, turnId);
    const terminalError = mutableAgent.lastError;
    if (!terminalError) {
      for (const key of this.crashRecoveryAttempts.keys()) {
        if (key.startsWith(`${mutableAgent.id}:`)) this.crashRecoveryAttempts.delete(key);
      }
    }
    const shouldHoldBusyForReplacement = mutableAgent.pendingReplacement && !terminalError;
    let nextLifecycle: "running" | "error" | "idle";
    if (shouldHoldBusyForReplacement) {
      nextLifecycle = "running";
    } else if (terminalError) {
      nextLifecycle = "error";
    } else {
      nextLifecycle = "idle";
    }
    mutableAgent.lifecycle = nextLifecycle;
    const persistenceHandle =
      mutableAgent.session.describePersistence() ??
      (mutableAgent.runtimeInfo?.sessionId
        ? { provider: mutableAgent.provider, sessionId: mutableAgent.runtimeInfo.sessionId }
        : null);
    if (persistenceHandle) {
      mutableAgent.persistence = normalizePersistenceForConfig(
        persistenceHandle,
        mutableAgent.config,
      );
    }
    this.logger.trace(
      {
        agentId: agent.id,
        provider: agent.provider,
        sessionId: mutableAgent.persistence?.sessionId ?? undefined,
        turnId,
        lifecycle: mutableAgent.lifecycle,
        terminalError,
        pendingReplacement: mutableAgent.pendingReplacement,
      },
      "agent.manager.finalize",
    );
    if (!shouldHoldBusyForReplacement) {
      this.touchUpdatedAt(mutableAgent);
      this.emitState(mutableAgent);
    }
  }

  private openActiveTurn(agent: ActiveManagedAgent, turnId: string, startedAt: Date): void {
    agent.activeTurnId = turnId;
    agent.activeTurnStartedAt = startedAt;
  }

  private applyActiveTurnTerminal(
    agent: ActiveManagedAgent,
    turnId?: string,
    fromHistory = false,
  ): ActiveTurnTerminalDisposition {
    if (fromHistory) return "stale";
    if (!agent.activeTurnId) return "untracked";
    if (turnId && agent.activeTurnId !== turnId) return "stale";
    agent.activeTurnId = null;
    agent.activeTurnStartedAt = null;
    return "closed_current";
  }

  async replaceAgentRun(
    agentId: string,
    prompt: AgentPromptInput,
    options?: AgentRunOptions,
    promptStart?: ForegroundPromptStart,
  ): Promise<AsyncGenerator<AgentStreamEvent>> {
    this.requireSessionAgent(agentId);
    return this.replaceRunInForegroundLane(agentId, prompt, options, promptStart);
  }

  async steerAgentRun(
    agentId: string,
    prompt: AgentPromptInput,
    options?: AgentSteerOptions,
  ): Promise<SteerResult> {
    const agent = this.requireSessionAgent(agentId);
    const expectedTurnId = agent.activeForegroundTurnId ?? agent.activeTurnId;
    if (!expectedTurnId || !agent.session.steerActiveTurn) {
      return { status: "unavailable" };
    }
    const result = await this.runSteerAdmission(agent, expectedTurnId, async () => {
      const admission = await agent.session.steerActiveTurn!(prompt, {
        ...options,
        expectedTurnId,
      });
      if (admission.status === "accepted") {
        await this.recordAcceptedSteer(
          agent,
          prompt,
          options?.clientMessageId,
          expectedTurnId,
          admission.providerMessageId,
        );
      }
      return admission;
    });
    // An unavailable answer is only safe to fall back from while this admission
    // still owns the active turn. Never let an A admission replace a later B.
    if (result.status === "unavailable" && agent.activeTurnId !== expectedTurnId) {
      throw new Error("Active turn changed before steering could be delivered");
    }
    return result;
  }

  async steerOrReplaceActiveTurn(
    agentId: string,
    prompt: AgentPromptInput,
    options?: AgentSteerOptions,
    promptStart?: ForegroundPromptStart,
  ): Promise<ActiveTurnSteerDispatchResult> {
    // A turn that is still starting has no id to steer yet. Replacing it would drop its
    // prompt, so wait until it is accepted (or fails) and steer the turn it became.
    await this.runs.waitForForegroundStart(agentId);
    const agent = this.requireSessionAgent(agentId);
    const expectedTurnId = agent.activeForegroundTurnId ?? agent.activeTurnId;
    if (!expectedTurnId) {
      return { status: "inactive" };
    }

    const result = agent.session.steerActiveTurn
      ? await this.runSteerAdmission(agent, expectedTurnId, async () => {
          const admission = await agent.session.steerActiveTurn!(prompt, {
            ...options,
            expectedTurnId,
          });
          if (admission.status === "accepted") {
            await this.recordAcceptedSteer(
              agent,
              prompt,
              options?.clientMessageId,
              expectedTurnId,
              admission.providerMessageId,
            );
          }
          return admission;
        })
      : { status: "unavailable" as const };
    if (result.status === "accepted") {
      return { status: "steered" };
    }

    // Providers without autonomous steering keep their existing dispatch behavior. The shared
    // admission may recognize the turn, but only an accepted steer can own it without replacement.
    if (agent.activeForegroundTurnId === null && agent.activeTurnId === expectedTurnId) {
      return { status: "inactive" };
    }

    await this.beforeSteerUnavailableFallback?.({ agentId, expectedTurnId });
    this.assertSteerAdmissionOwnsTurn(agent, expectedTurnId);
    return {
      status: "replaced",
      iterator: await this.replaceAdmittedForegroundTurn(
        agent,
        expectedTurnId,
        prompt,
        stripSteerOptions(options),
        promptStart,
      ),
    };
  }

  private assertSteerAdmissionOwnsTurn(agent: ActiveManagedAgent, expectedTurnId: string): void {
    if (agent.activeTurnId !== expectedTurnId) {
      throw new Error("Active turn changed before steering could be delivered");
    }
  }

  private async runSteerAdmission<T>(
    agent: ActiveManagedAgent,
    expectedTurnId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    return this.runForegroundMutation(agent.id, async () => {
      await this.drainSessionEvents(agent.id);
      this.agentStreamCoalescer.flushFor(agent.id);
      this.assertSteerAdmissionOwnsTurn(agent, expectedTurnId);
      const barrier: SteerEventBarrier = { events: [] };
      this.steerEventBarriers.set(agent.id, barrier);
      try {
        return await operation();
      } finally {
        if (this.steerEventBarriers.get(agent.id) === barrier) {
          this.steerEventBarriers.delete(agent.id);
        }
        for (const event of barrier.events) {
          this.enqueueSessionEvent(agent.id, event);
        }
        await this.drainSessionEvents(agent.id);
      }
    });
  }

  private async runForegroundMutation<T>(agentId: string, operation: () => Promise<T>): Promise<T> {
    return this.runQueuedMutation(this.foregroundMutationTails, agentId, operation);
  }

  private async runQueuedMutation<T>(
    tails: Map<string, Promise<void>>,
    agentId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = tails.get(agentId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(operation);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    tails.set(agentId, tail);
    try {
      return await run;
    } finally {
      if (tails.get(agentId) === tail) {
        tails.delete(agentId);
      }
    }
  }

  private async replaceAdmittedForegroundTurn(
    agent: ActiveManagedAgent,
    expectedTurnId: string,
    prompt: AgentPromptInput,
    options?: AgentRunOptions,
    promptStart?: ForegroundPromptStart,
  ): Promise<AsyncGenerator<AgentStreamEvent>> {
    this.assertSteerAdmissionOwnsTurn(agent, expectedTurnId);
    return this.replaceRunInForegroundLane(agent.id, prompt, options, promptStart, (live) =>
      this.assertSteerAdmissionOwnsTurn(live, expectedTurnId),
    );
  }

  /**
   * Cancels the current run and reserves its replacement in one foreground mutation, so a
   * concurrent replacement or Stop cannot land between the cancel and the new run's start.
   */
  private async replaceRunInForegroundLane(
    agentId: string,
    prompt: AgentPromptInput,
    options: AgentRunOptions | undefined,
    promptStart?: ForegroundPromptStart,
    assertAdmission?: (agent: ActiveManagedAgent) => void,
  ): Promise<AsyncGenerator<AgentStreamEvent>> {
    // Replacements queue in arrival order; each one holds the foreground lane only while
    // it cancels and reserves, so Stop is never stuck behind a replacement that is waiting.
    return this.runQueuedMutation(this.replacementMutationTails, agentId, () =>
      this.replaceRunWhenAdmitted(agentId, prompt, options, promptStart, assertAdmission),
    );
  }

  private async replaceRunWhenAdmitted(
    agentId: string,
    prompt: AgentPromptInput,
    options: AgentRunOptions | undefined,
    promptStart?: ForegroundPromptStart,
    assertAdmission?: (agent: ActiveManagedAgent) => void,
  ): Promise<AsyncGenerator<AgentStreamEvent>> {
    let stalledStart: PendingForegroundRun | null = null;
    for (;;) {
      const admission = await this.runForegroundMutation(agentId, async () => {
        // Resolve the agent inside the lane: a reload while this send waited replaces it.
        const agent = this.requireSessionAgent(agentId);
        // A run that is still starting has no turn to interrupt yet. Canceling it would drop
        // its prompt, so wait for it outside the lane, where Stop can still reach it. A start
        // that outlasts the rescue timeout is canceled like any other run.
        const starting = this.runs.getPendingRun(agent.id);
        if (starting && starting.start.status !== "started" && starting !== stalledStart) {
          return { status: "starting" as const, run: starting };
        }
        assertAdmission?.(agent);
        if (!this.hasInFlightRun(agent.id)) {
          return {
            status: "reserved" as const,
            iterator: this.streamAgent(agent.id, prompt, options, promptStart),
          };
        }
        agent.pendingReplacement = true;
        agent.lifecycle = "running";
        this.touchUpdatedAt(agent);
        this.emitState(agent);
        try {
          const result = await this.cancelAgentRunNow(agent.id);
          if (result.status === "refused") {
            throw new AgentRunCancellationError(agent.id, "replace");
          }
          return {
            status: "reserved" as const,
            iterator: this.streamAgent(agent.id, prompt, options, promptStart),
          };
        } catch (error) {
          agent.pendingReplacement = false;
          throw error;
        }
      });
      if (admission.status === "reserved") {
        return admission.iterator;
      }
      const started = await this.waitWithTimeout({
        operation: Promise.race([admission.run.turnStartedPromise, admission.run.settledPromise]),
        timeoutMs: this.rescueTimeouts.interruptSessionMs,
      });
      if (started === "timed_out") {
        stalledStart = admission.run;
      }
    }
  }

  private async recordAcceptedSteer(
    agent: ActiveManagedAgent,
    prompt: AgentPromptInput,
    clientMessageId: string | undefined,
    expectedTurnId: string,
    providerMessageId: string | undefined,
  ): Promise<void> {
    if (!clientMessageId) {
      return;
    }
    this.recordSubmittedPrompt(agent, prompt, clientMessageId, "accepted", {
      messageId: clientMessageId,
      turnId: expectedTurnId,
      ...(providerMessageId ? { providerMessageId } : {}),
    });
    this.emitState(agent);
  }

  async waitForAgentRunStart(agentId: string, options?: WaitForAgentStartOptions): Promise<void> {
    const snapshot = this.getAgent(agentId);
    if (!snapshot) {
      throw new Error(`Agent ${agentId} not found`);
    }

    const pendingRun = this.runs.getPendingRun(agentId);
    if (
      (snapshot.lifecycle === "running" || pendingRun?.start.status === "started") &&
      !snapshot.pendingReplacement
    ) {
      return;
    }

    if (!snapshot.activeForegroundTurnId && !pendingRun && !snapshot.pendingReplacement) {
      throw new Error(`Agent ${agentId} has no pending run`);
    }

    if (options?.signal?.aborted) {
      throw createAbortError(options.signal, "wait_for_agent_start aborted");
    }

    await new Promise<void>((resolvePromise, reject) => {
      if (options?.signal?.aborted) {
        reject(createAbortError(options.signal, "wait_for_agent_start aborted"));
        return;
      }

      let unsubscribe: (() => void) | null = null;
      let abortHandler: (() => void) | null = null;

      const cleanup = () => {
        if (unsubscribe) {
          try {
            unsubscribe();
          } catch {
            // ignore cleanup errors
          }
          unsubscribe = null;
        }
        if (abortHandler && options?.signal) {
          try {
            options.signal.removeEventListener("abort", abortHandler);
          } catch {
            // ignore cleanup errors
          }
          abortHandler = null;
        }
      };

      const finishOk = () => {
        cleanup();
        resolvePromise();
      };

      const finishErr = (error: unknown) => {
        cleanup();
        reject(error);
      };

      if (options?.signal) {
        abortHandler = () =>
          finishErr(createAbortError(options.signal, "wait_for_agent_start aborted"));
        options.signal.addEventListener("abort", abortHandler, { once: true });
      }

      const checkCurrentState = () => {
        const current = this.getAgent(agentId);
        if (!current) {
          finishErr(new Error(`Agent ${agentId} not found`));
          return true;
        }

        const currentPendingRun = this.runs.getPendingRun(agentId);
        if (
          (current.lifecycle === "running" || currentPendingRun?.start.status === "started") &&
          !current.pendingReplacement
        ) {
          finishOk();
          return true;
        }

        if (currentPendingRun?.start.status === "failed") {
          finishErr(new Error(currentPendingRun.start.error));
          return true;
        }

        if (current.lifecycle === "error" && !currentPendingRun) {
          finishErr(new Error(current.lastError ?? `Agent ${agentId} failed to start`));
          return true;
        }

        if (!currentPendingRun && !current.activeForegroundTurnId && !current.pendingReplacement) {
          finishErr(new Error(`Agent ${agentId} run finished before starting`));
          return true;
        }

        return false;
      };

      unsubscribe = this.subscribe(
        (event) => {
          if (event.type !== "agent_state" || event.agent.id !== agentId) {
            return;
          }
          checkCurrentState();
        },
        { agentId, replayState: false },
      );

      checkCurrentState();
    });
  }

  async askUserQuestion(
    agentId: string,
    input: AskUserQuestionInput,
  ): Promise<AskUserQuestionResult> {
    const agent = this.requireSessionAgent(agentId);
    const requestId = `ask-user-${randomUUID()}`;
    const request = buildAskUserPermissionRequest({
      id: requestId,
      provider: agent.provider,
      title: input.title,
      questions: input.questions,
    });
    const response = new Promise<AgentPermissionResponse>((settle) => {
      this.pendingCallerQuestions.set(requestId, { agentId: agent.id, settle });
    });
    try {
      await this.dispatchSessionEvent(agent, {
        type: "permission_requested",
        provider: agent.provider,
        request,
        turnId: agent.activeForegroundTurnId ?? undefined,
      });
    } catch (error) {
      this.pendingCallerQuestions.delete(requestId);
      throw error;
    }
    return answersFromPermissionResponse(await response);
  }

  async respondToPermission(
    agentId: string,
    requestId: string,
    response: AgentPermissionResponse,
  ): Promise<AgentPermissionResult | void> {
    const agent = this.requireAgent(agentId);
    if (agent.inFlightPermissionResponses.has(requestId)) {
      throw new Error("A response to this permission request is already being submitted");
    }
    agent.inFlightPermissionResponses.add(requestId);

    try {
      const caller = this.takeCallerQuestion(agentId, requestId);
      let result: AgentPermissionResult | void = undefined;
      if (caller) {
        caller.settle(response);
        await this.dispatchSessionEvent(agent, {
          type: "permission_resolved",
          provider: agent.provider,
          requestId,
          resolution: response,
          turnId: agent.activeForegroundTurnId ?? undefined,
        });
      } else {
        result = await agent.session.respondToPermission(requestId, response);
        agent.pendingPermissions.delete(requestId);
        try {
          await this.refreshSessionState(agent);
        } catch {
          // Ignore refresh errors - state sync after permission approval is best effort.
        }
      }

      this.touchUpdatedAt(agent);
      await this.persistSnapshot(agent);
      this.emitState(agent);

      const bufferedResolution = agent.bufferedPermissionResolutions.get(requestId);
      if (bufferedResolution) {
        agent.bufferedPermissionResolutions.delete(requestId);
        this.dispatchStream(agent.id, bufferedResolution, { timestamp: new Date().toISOString() });
      }

      return result;
    } finally {
      agent.inFlightPermissionResponses.delete(requestId);
      agent.bufferedPermissionResolutions.delete(requestId);
    }
  }

  async cancelAgentRun(agentId: string): Promise<AgentRunCancellationResult> {
    const cancellation = this.runForegroundMutation(agentId, () => {
      this.requireSessionAgent(agentId).pendingReplacement = false;
      return this.cancelAgentRunNow(agentId);
    });
    this.pendingCancellations.set(agentId, cancellation);
    try {
      return await cancellation;
    } finally {
      if (this.pendingCancellations.get(agentId) === cancellation) {
        this.pendingCancellations.delete(agentId);
      }
    }
  }

  private async cancelAgentRunNow(agentId: string): Promise<AgentRunCancellationResult> {
    const agent = this.requireSessionAgent(agentId);
    // A user interrupt wins over any scheduled goal auto-continuation.
    this.cancelGoalContinuationTimer(agentId);
    const run =
      this.runs.getRun(agentId) ??
      (agent.lifecycle === "running" ? this.runs.trackAutonomousRun(agentId, null) : null);
    if (!run) {
      return { status: "not_running" };
    }

    const interruptAcknowledged = await this.interruptSession(agent.session, agentId);
    const settlement = await this.waitWithTimeout({
      operation: run.settledPromise,
      timeoutMs: interruptAcknowledged
        ? INTERRUPT_SESSION_TIMEOUT_MS
        : this.rescueTimeouts.interruptSessionMs,
    });

    if (!interruptAcknowledged) {
      return { status: settlement === "completed" ? "settled" : "refused" };
    }

    const runTurnId = this.runs.getTurnId(agentId);
    if (settlement === "timed_out" && runTurnId) {
      this.logger.warn(
        { agentId, turnId: runTurnId, kind: run.kind },
        "cancelAgentRun: acknowledged turn still active after timeout, force-canceling",
      );
      await this.dispatchSessionEvent(agent, {
        type: "turn_canceled",
        provider: agent.provider,
        reason: "interrupted",
        turnId: runTurnId,
      });
      await run.settledPromise;
    } else if (settlement === "timed_out" && run.kind === "foreground") {
      this.logger.warn(
        { agentId, kind: run.kind },
        "cancelAgentRun: acknowledged pending turn still active after timeout, clearing it",
      );
      this.runs.settleForegroundRun(agentId, run.token);
      if (!agent.pendingReplacement) {
        agent.lifecycle = "idle";
        this.touchUpdatedAt(agent);
        this.emitState(agent);
      }
    } else if (settlement === "timed_out" && run.kind === "autonomous") {
      this.logger.warn(
        { agentId, kind: run.kind },
        "cancelAgentRun: acknowledged turn still active after timeout, force-canceling",
      );
      await this.dispatchSessionEvent(agent, {
        type: "turn_canceled",
        provider: agent.provider,
        reason: "interrupted",
      });
    }

    if (agent.pendingPermissions.size > 0) {
      this.resolvePendingPermissionsForAgent(agent, agent.provider, undefined, "Interrupted");
      this.touchUpdatedAt(agent);
      this.emitState(agent);
    }
    return { status: "settled" };
  }

  private async cancelAgentRunBefore(
    agentId: string,
    action: "reload" | "replace" | "rewind",
  ): Promise<void> {
    const result = await this.cancelAgentRun(agentId);
    if (result.status === "refused") {
      throw new AgentRunCancellationError(agentId, action);
    }
  }

  private async interruptSession(session: AgentSession, agentId: string): Promise<boolean> {
    try {
      const result = await this.waitWithTimeout({
        operation: session.interrupt(),
        timeoutMs: this.rescueTimeouts.interruptSessionMs,
        onLateError: (error) => {
          this.logger.warn(
            { err: error, agentId },
            "Session interrupt failed after timeout during cancel",
          );
        },
      });

      if (result === "timed_out") {
        this.logger.warn(
          { agentId, timeoutMs: this.rescueTimeouts.interruptSessionMs },
          "Timed out interrupting session during cancel",
        );
        return false;
      }
      return true;
    } catch (error) {
      this.logger.error({ err: error, agentId }, "Failed to interrupt session");
      return false;
    }
  }

  getPendingPermissions(agentId: string): AgentPermissionRequest[] {
    const agent = this.requireSessionAgent(agentId);
    return Array.from(agent.pendingPermissions.values());
  }

  private peekPendingPermission(agent: ManagedAgent): AgentPermissionRequest | null {
    const iterator = agent.pendingPermissions.values().next();
    return iterator.done ? null : iterator.value;
  }

  /**
   * Hydrates the runtime timeline from provider history. No-ops if already hydrated.
   */
  async hydrateTimelineFromProvider(
    agentId: string,
    options?: HydrateTimelineOptions,
  ): Promise<void> {
    const agent = this.requireSessionAgent(agentId);
    await this.hydrateTimelineFromLegacyProviderHistory(agent, options);
  }

  /**
   * Appends provider messages the durable timeline is missing, without
   * deleting anything.
   *
   * A resumed chat keeps its persisted timeline, so `historyPrimed` skips the
   * destructive prime path. Anything the provider gained while the daemon was
   * down — another client talking to the same session — only shows up here.
   * The merge walks durable rows and provider items in order, so repeated
   * identical messages stay separate and Paseo-only rows (goal notices, system
   * errors, the porting marker) survive.
   */
  async reconcileTimelineFromProvider(
    agentId: string,
    options?: ReconcileTimelineOptions,
  ): Promise<ReconcileTimelineResult> {
    const agent = this.requireSessionAgent(agentId);

    // A live turn owns the tail: its deltas are already landing as rows, so
    // merging a snapshot of it here would duplicate the assistant message.
    // Checked before stamping the throttle: a skipped attempt must not delay
    // the catch-up that runs when the user opens the chat after the turn.
    if (this.hasInFlightRun(agentId)) {
      return { appended: 0, diverged: false, skipped: "running" };
    }

    agent.lastProviderSyncAt = Date.now();

    const providerEntries = await this.collectProviderTimelineEntries(agent);

    const rows = this.timelineStore.has(agentId) ? this.timelineStore.getRows(agentId) : [];
    const plan = planTimelineReconciliation(rowsSinceLastPort(rows), providerEntries);

    if (plan.diverged) {
      this.logger.warn(
        {
          agentId,
          providerItems: providerEntries.length,
          durableRows: rows.length,
          matched: plan.matched,
        },
        "Provider history diverges from the durable timeline; skipping timeline reconciliation",
      );
      return { appended: 0, diverged: true, skipped: "diverged" };
    }

    if (plan.appended.length === 0) {
      agent.historyPrimed = true;
      return { appended: 0, diverged: false };
    }

    const appendedRows = this.appendReconciledTimelineRows(
      agent,
      plan.appended,
      options?.broadcast ?? false,
    );
    this.materializeTaskWorkers(agent, { broadcast: options?.broadcast ?? false });
    this.markReconciledTimeline(
      agent,
      appendedRows,
      options?.markUnread === true,
      options?.preserveAttention === true,
    );

    this.logger.info(
      { agentId, appended: appendedRows.length },
      "Reconciled durable timeline from provider history",
    );
    return { appended: appendedRows.length, diverged: false };
  }

  private async collectProviderTimelineEntries(
    agent: ActiveManagedAgent,
  ): Promise<ProviderTimelineEntry[]> {
    const entries: ProviderTimelineEntry[] = [];
    for await (const rawEvent of agent.session.streamHistory()) {
      const event = limitAgentStreamEventContent(rawEvent);
      if (event.type !== "timeline") continue;
      for (const item of projectAgentMessages(event.item)) {
        if (item.type === "user_message" && item.text.trim().length === 0) continue;
        if (!isReconcilableProviderItem(item)) continue;
        entries.push({
          item,
          ...(event.timestamp ? { timestamp: event.timestamp } : {}),
          ...(event.turnId ? { turnId: event.turnId } : {}),
        });
      }
    }
    return entries;
  }

  private appendReconciledTimelineRows(
    agent: ActiveManagedAgent,
    entries: readonly ProviderTimelineEntry[],
    broadcast: boolean,
  ): AgentTimelineRow[] {
    const appendedRows: AgentTimelineRow[] = [];
    for (const entry of entries) {
      const row = this.recordTimeline(agent.id, entry.item, {
        ...(entry.timestamp ? { timestamp: entry.timestamp } : {}),
        ...(entry.turnId ? { turnId: entry.turnId } : {}),
      });
      appendedRows.push(row);
      if (!broadcast) continue;
      this.dispatchStream(
        agent.id,
        {
          type: "timeline",
          item: row.item,
          provider: agent.provider,
          ...(entry.turnId ? { turnId: entry.turnId } : {}),
        },
        {
          seq: row.seq,
          epoch: this.timelineStore.getEpoch(agent.id),
          timestamp: row.timestamp,
        },
      );
    }
    return appendedRows;
  }

  private markReconciledTimeline(
    agent: ActiveManagedAgent,
    appendedRows: readonly AgentTimelineRow[],
    markUnread: boolean,
    preserveAttention: boolean,
  ): void {
    agent.historyPrimed = true;
    if (appendedRows.some((row) => row.item.type === "user_message")) {
      agent.lastUserMessageAt = new Date();
    }
    this.touchUpdatedAt(agent);

    const lastAppended = appendedRows.at(-1);
    if (markUnread && lastAppended && isAgentOutputItem(lastAppended.item)) {
      this.markExternalActivityAttention(agent, preserveAttention);
      return;
    }
    this.emitState(agent);
  }

  /**
   * Best-effort catch-up for a chat opened long after the provider stream went
   * quiet. Throttled so timeline fetches do not re-read provider history every
   * time the user switches chats, and skipped entirely while the stream is still
   * delivering events: then the live path already owns the tail.
   */
  async syncTimelineFromProvider(agentId: string): Promise<void> {
    const agent = this.agents.get(agentId);
    if (!agent || agent.session === null || agent.internal) return;
    const now = Date.now();
    if (now - (agent.lastProviderSyncAt ?? 0) < PROVIDER_TIMELINE_SYNC_INTERVAL_MS) return;
    if (now - (agent.lastProviderEventAt ?? 0) < PROVIDER_TIMELINE_SYNC_INTERVAL_MS) return;
    try {
      await this.reconcileTimelineFromProvider(agentId);
    } catch (error) {
      this.logger.warn({ err: error, agentId }, "Provider timeline sync failed");
    }
  }

  /**
   * Marks the chat unread after external provider activity. Reuses the
   * `finished` reason so clients keep one unread concept.
   */
  private markExternalActivityAttention(agent: ActiveManagedAgent, preserveReason = false): void {
    if (agent.internal || agent.notifyUser === false) return;
    if (preserveReason && agent.attention?.requiresAttention) {
      this.touchUpdatedAt(agent);
      this.emitState(agent);
      return;
    }
    agent.attention = {
      requiresAttention: true,
      attentionReason: "finished",
      attentionTimestamp: new Date(),
    };
    this.touchUpdatedAt(agent);
    this.emitState(agent);
    this.broadcastAgentAttention(agent, "finished");
  }

  async rewind(agentId: string, messageId: string, mode: RewindMode): Promise<void> {
    let agent = this.requireSessionAgent(agentId);
    if (this.historySessions.has(agent.session)) {
      agent = await this.ensureInteractiveSession(agentId);
    }
    // An interactive session must acquire its rewind lock without yielding.

    const submittedRow = this.timelineStore
      .getRows(agentId)
      .find(
        (row) =>
          row.item.type === "user_message" &&
          row.item.messageId === messageId &&
          row.item.clientMessageId === messageId,
      );
    if (submittedRow && !submittedRow.providerMessageId) {
      throw new Error("Cannot rewind before the provider acknowledges the submitted prompt");
    }
    const providerMessageId = submittedRow?.providerMessageId ?? messageId;

    if (this.hasInFlightRun(agentId)) {
      await this.cancelAgentRunBefore(agentId, "rewind");
    }

    const lock = this.runs.createPendingRun(agentId);
    try {
      this.logger.info(
        { agentId, provider: agent.provider, messageId, mode },
        "agent.rewind.start",
      );
      await invokeRewindCapability(agent.session, { messageId: providerMessageId, mode });
      if (mode !== "files") {
        await this.hydrateTimelineFromProvider(agentId, {
          force: true,
          broadcast: true,
          broadcastTimeline: false,
        });
        this.dispatch({
          type: "timeline_replacement",
          agentId,
          epoch: this.timelineStore.getEpoch(agentId),
        });
      }
      // Rewind stages provider events under the run lock; publish its final state directly.
      this.refreshSessionPersistence(agent);
      await this.refreshSessionState(agent, { emit: false });
      await this.persistSnapshot(agent);
      this.emitState(agent, { persist: false });
      this.logger.info(
        { agentId, provider: agent.provider, messageId, mode },
        "agent.rewind.complete",
      );
    } catch (error) {
      // Native rewind can commit a fork before history refresh fails. Recovery
      // must resume that latest handle rather than the abandoned conversation.
      this.refreshSessionPersistence(agent);
      await this.persistSnapshot(agent);
      this.logger.warn(
        { err: error, agentId, provider: agent.provider, messageId, mode },
        "agent.rewind.failed",
      );
      throw error;
    } finally {
      this.runs.settleForegroundRun(agentId, lock.token);
    }
  }

  async deleteAgentState(agentId: string): Promise<void> {
    this.discardRetainedAgentState(agentId);
    await this.deleteCommittedTimeline(agentId);
  }

  /** Broadcast a deletion daemon-wide so other sessions drop the agent from their replica. */
  notifyAgentRemoved(agent: Pick<StoredAgentRecord, "id" | "workspaceId" | "internal">): void {
    this.dispatch({
      type: "agent_removed",
      agentId: agent.id,
      workspaceId: agent.workspaceId,
      internal: agent.internal === true,
    });
  }

  async deleteCommittedTimeline(agentId: string): Promise<void> {
    await this.durableTimelineStore?.deleteAgent(agentId);
  }

  async getLastAssistantMessage(agentId: string): Promise<string | null> {
    // An archived ephemeral agent drops its timeline; its retired snapshot keeps
    // the final answer long enough for a waiter or finish subscription to read it.
    const retiredMessage = this.getRetiredInternalAgent(agentId)?.lastMessage ?? null;
    if (!this.timelineStore.has(agentId)) {
      return (await this.durableTimelineStore?.getLastAssistantMessage(agentId)) ?? retiredMessage;
    }
    return (await this.getLastAssistantMessageFromStores(agentId)) ?? retiredMessage;
  }

  private getLastAssistantMessageFromTimeline(
    timeline: readonly AgentTimelineItem[],
  ): string | null {
    return (
      this.getLastAssistantMessageSegmentFromTimeline(timeline.map((item) => ({ item })))?.text ??
      null
    );
  }

  private getLastAssistantMessageSegmentFromTimeline(
    timeline: readonly Pick<AgentTimelineRow, "item" | "turnId">[],
  ): { text: string; startsAtBeginning: boolean } | null {
    // Collect the chunks of the last assistant message (Claude streams chunks). A turn the
    // provider starts on its own has no user message before its reply.
    const chunks: string[] = [];
    let startsAtBeginning = false;
    for (let i = timeline.length - 1; i >= 0; i--) {
      const { item } = timeline[i];
      if (chunks.length > 0 && !continuesAssistantMessage(timeline[i], timeline[i + 1])) {
        break;
      }
      if (item.type !== "assistant_message") continue;
      chunks.push(item.text);
      startsAtBeginning = i === 0;
    }

    if (!chunks.length) {
      return null;
    }

    return {
      text: chunks.toReversed().join(""),
      startsAtBeginning,
    };
  }

  private async getLastAssistantMessageFromStores(agentId: string): Promise<string | null> {
    const liveSegment = this.getLastAssistantMessageSegmentFromTimeline(
      this.timelineStore.getRows(agentId),
    );
    if (!this.durableTimelineStore) {
      return liveSegment?.text ?? null;
    }
    if (!liveSegment) {
      return await this.durableTimelineStore.getLastAssistantMessage(agentId);
    }
    if (!liveSegment.startsAtBeginning) {
      return liveSegment.text;
    }
    const lastDurableItem = await this.durableTimelineStore.getLastItem(agentId);
    if (lastDurableItem?.type !== "assistant_message") {
      return liveSegment.text;
    }
    const durableMessage = await this.durableTimelineStore.getLastAssistantMessage(agentId);
    return durableMessage ? `${durableMessage}${liveSegment.text}` : liveSegment.text;
  }

  private async getLastItemFromStores(agentId: string): Promise<AgentTimelineItem | null> {
    const lastLiveItem = this.timelineStore.getLastItem(agentId);
    return lastLiveItem ?? (await this.durableTimelineStore?.getLastItem(agentId)) ?? null;
  }

  async waitForAgentEvent(
    agentId: string,
    options?: WaitForAgentOptions,
  ): Promise<WaitForAgentResult> {
    const snapshot = this.getAgent(agentId);
    if (!snapshot) {
      throw new Error(`Agent ${agentId} not found`);
    }

    const pendingForegroundRun = this.runs.getPendingRun(agentId);
    const hasForegroundTurn =
      Boolean(snapshot.activeForegroundTurnId) || Boolean(pendingForegroundRun);

    const immediatePermission = this.peekPendingPermission(snapshot);
    if (immediatePermission) {
      return {
        status: snapshot.lifecycle,
        permission: immediatePermission,
        lastMessage: await this.getLastAssistantMessage(agentId),
      };
    }

    const initialStatus = snapshot.lifecycle;
    const initialBusy = isAgentBusy(initialStatus) || hasForegroundTurn;
    const waitForActive = options?.waitForActive ?? false;
    if (!waitForActive && !initialBusy) {
      return {
        status: initialStatus,
        permission: null,
        lastMessage: await this.getLastAssistantMessage(agentId),
      };
    }
    if (waitForActive && !initialBusy && !hasForegroundTurn) {
      return {
        status: initialStatus,
        permission: null,
        lastMessage: await this.getLastAssistantMessage(agentId),
      };
    }

    if (options?.signal?.aborted) {
      throw createAbortError(options.signal, "wait_for_agent aborted");
    }

    return await new Promise<WaitForAgentResult>((resolvePromise, reject) => {
      // Bug #1 Fix: Check abort signal AGAIN inside Promise constructor
      // to avoid race condition between pre-Promise check and abort listener registration
      if (options?.signal?.aborted) {
        reject(createAbortError(options.signal, "wait_for_agent aborted"));
        return;
      }

      let currentStatus: AgentLifecycleStatus = initialStatus;
      let hasStarted =
        isAgentBusy(initialStatus) ||
        Boolean(snapshot.activeForegroundTurnId) ||
        pendingForegroundRun?.start.status === "started";
      let terminalStatusOverride: AgentLifecycleStatus | null = null;
      let finished = false;

      // Bug #3 Fix: Declare unsubscribe and abortHandler upfront so cleanup can reference them
      let unsubscribe: (() => void) | null = null;
      let abortHandler: (() => void) | null = null;

      const cleanup = () => {
        // Clean up subscription
        if (unsubscribe) {
          try {
            unsubscribe();
          } catch {
            // ignore cleanup errors
          }
          unsubscribe = null;
        }

        // Clean up abort listener
        if (abortHandler && options?.signal) {
          try {
            options.signal.removeEventListener("abort", abortHandler);
          } catch {
            // ignore cleanup errors
          }
          abortHandler = null;
        }
      };

      const finish = (permission: AgentPermissionRequest | null) => {
        if (finished) {
          return;
        }
        finished = true;
        cleanup();
        void this.getLastAssistantMessage(agentId)
          .then((lastMessage) => {
            resolvePromise({
              status: currentStatus,
              permission,
              lastMessage,
            });
            return;
          })
          .catch(reject);
      };

      // Bug #3 Fix: Set up abort handler BEFORE subscription
      // to ensure cleanup handlers exist before callback can fire
      if (options?.signal) {
        abortHandler = () => {
          cleanup();
          reject(createAbortError(options.signal, "wait_for_agent aborted"));
        };
        options.signal.addEventListener("abort", abortHandler, { once: true });
      }

      // Bug #3 Fix: Now subscribe with cleanup handlers already in place
      // This prevents race condition if callback fires synchronously with replayState: true
      unsubscribe = this.subscribe(
        (event) => {
          if (event.type === "agent_state") {
            currentStatus = event.agent.lifecycle;
            const pending = this.peekPendingPermission(event.agent);
            if (pending) {
              finish(pending);
              return;
            }
            if (isAgentBusy(event.agent.lifecycle)) {
              hasStarted = true;
              return;
            }
            if (!waitForActive || hasStarted) {
              if (terminalStatusOverride) {
                currentStatus = terminalStatusOverride;
              }
              finish(null);
            }
            return;
          }

          if (event.type === "agent_stream") {
            if (event.event.type === "permission_requested") {
              finish(event.event.request);
              return;
            }
            if (event.event.type === "turn_failed") {
              hasStarted = true;
              terminalStatusOverride = "error";
              return;
            }
            if (event.event.type === "turn_completed") {
              hasStarted = true;
            }
            if (event.event.type === "turn_canceled") {
              hasStarted = true;
            }
          }
        },
        { agentId, replayState: true },
      );
    });
  }

  /**
   * A resumed provider session can end up with a different native session id
   * than the persisted handle (for example, an ACP provider that no longer has
   * the old session opens a fresh one). When that happens, persist the handle
   * from the live session so the next reload does not reuse the stale id.
   */
  private resolveRegisteredPersistence(
    session: AgentSession,
    provided: AgentPersistenceHandle | undefined,
  ): AgentPersistenceHandle | null {
    const described = session.describePersistence();
    if (session.didRecreateSessionOnResume?.() && described) {
      return described;
    }
    return provided ?? described;
  }

  private async registerSession(
    session: AgentSession,
    openedConfig: AgentSessionConfig,
    agentId: string,
    options: {
      createdAt?: Date;
      updatedAt?: Date;
      lastUserMessageAt?: Date | null;
      labels?: Record<string, string>;
      metadata?: AgentMetadata;
      timeline?: AgentTimelineItem[];
      timelineRows?: AgentTimelineRow[];
      timelineNextSeq?: number;
      persistence?: AgentPersistenceHandle;
      historyPrimed?: boolean;
      lastUsage?: AgentUsage;
      lastError?: string;
      attention?: AttentionState;
      /**
       * Bringing a known agent back, rather than starting a new one. Its timestamps and
       * attention come from what was already recorded, and installing the session is not
       * activity in it.
       */
      /**
       * The effective options the opening resolved before the session started. Registration
       * starts from these rather than reading the defaults again, which may have been edited
       * while the provider was opening.
       */
      launchedOptions: ProviderOptions;
      restoring?: boolean;
      initialTitle?: string | null;
      publishWhenReady?: boolean;
      workspaceId?: string;
      modelRouterId?: string | null;
      owner?: AgentOwner;
      migratedFrom?: StoredAgentRecord["migratedFrom"];
      migratedTo?: StoredAgentRecord["migratedTo"];
      portedTimeline?: AgentTimelineRow[];
      goal?: AgentGoal;
      idleTimeoutMs?: number;
      background?: boolean;
      notifyUser?: boolean;
      launchEnv?: Record<string, string>;
      /** True while a ported record's provider session has never started; see ManagedAgentBase. */
      pendingPortedImages?: boolean;
    },
  ): Promise<ManagedAgent> {
    let registered = false;
    try {
      this.assertAcceptingAgentRegistrations();
      const config = this.withOpenedOptions({ config: openedConfig, session });
      const resolvedAgentId = validateAgentId(agentId, "registerSession");
      if (this.agents.has(resolvedAgentId)) {
        throw new Error(`Agent with id ${resolvedAgentId} already exists`);
      }
      const initialPersistedTitle = await this.resolveInitialPersistedTitle(
        resolvedAgentId,
        config,
        options?.initialTitle ?? null,
      );

      const now = new Date();
      const { durableTimelineHasRows } = await this.initializeAgentTimelineForRegister({
        agentId: resolvedAgentId,
        now,
        options,
      });

      const managed = this.buildManagedAgentForRegister({
        resolvedAgentId,
        session,
        config,
        effectiveOptions: this.openedEffectiveOptions({
          session,
          launchedOptions: options.launchedOptions,
        }),
        now,
        durableTimelineHasRows,
        background: options?.background === true,
        notifyUser: options?.notifyUser,
        options,
      });

      // Read history before publishing the agent: a provider failure must leave the
      // session unregistered so the registration catch closes it.
      const startupHistory: AgentStreamEvent[] = [];
      if (session.initialTimeline?.length && !managed.historyPrimed) {
        for await (const event of session.streamHistory()) {
          startupHistory.push(limitAgentStreamEventContent(event));
        }
      }

      this.assertAcceptingAgentRegistrations();
      this.runtimeCleanupIdentities.set(session, Object.freeze({ openedAt: Date.now() }));
      this.agents.set(resolvedAgentId, managed);
      this.runtimeLoadedAt.set(session, now.getTime());
      registered = true;
      // Initialize previousStatus to track transitions
      this.previousStatuses.set(resolvedAgentId, managed.lifecycle);
      if (session.initialTimeline?.length) {
        if (!managed.historyPrimed) {
          // Legacy/imported chats need their existing history before startup rows.
          await this.primeTimelineFromLegacyProviderHistory(managed, false, startupHistory);
        } else {
          for (const entry of buildImportedTimelineRows(session.initialTimeline)) {
            this.recordTimeline(managed.id, entry.item, { timestamp: entry.timestamp });
          }
        }
        this.refreshSessionPersistence(managed);
      }
      await this.refreshRuntimeInfo(managed, { emit: false });
      this.assertAgentRegistrationActive(managed);
      await this.persistSnapshot(managed, {
        title: initialPersistedTitle,
      });
      this.assertAgentRegistrationActive(managed);
      if (!options?.publishWhenReady) {
        this.emitState(managed, { persist: false });
      }

      await this.refreshSessionState(managed, { emit: false });
      this.assertAgentRegistrationActive(managed);
      managed.lifecycle = "idle";
      // Stamping now over a restored timestamp rewrote the workspace's "last used" in the
      // sidebar every time a chat was reopened, because workspace `statusEnteredAt` is
      // re-derived from persisted agent `updatedAt` on every daemon start.
      if (!options?.restoring) {
        this.touchUpdatedAt(managed);
      }
      await this.persistSnapshot(managed);
      this.assertAgentRegistrationActive(managed);
      this.emitState(managed, { persist: false });
      this.subscribeToSession(managed);
      this.reportProviderSessionTitle(managed);
      await this.drainSessionEvents(managed.id);
      this.assertAgentRegistrationActive(managed);
      this.fireObservedSessionStartIfInteractive(managed, session);
      return { ...managed };
    } catch (error) {
      if (!registered) {
        await this.closeUnregisteredSession(session);
      }
      throw error;
    }
  }

  private assertAcceptingAgentRegistrations(): void {
    if (!this.acceptingAgentRegistrations) {
      throw new AgentManagerShuttingDownError();
    }
  }

  private assertAgentRegistrationActive(agent: ActiveManagedAgent): void {
    if (!this.acceptingAgentRegistrations || this.agents.get(agent.id) !== agent) {
      throw new AgentManagerShuttingDownError();
    }
  }

  private async closeUnregisteredSession(session: AgentSession): Promise<void> {
    try {
      await session.close();
    } catch (error) {
      this.logger.warn({ err: error }, "Failed to close unregistered agent session");
    }
  }

  private async requireExternalMcpSupport(
    session: AgentSession,
    launchConfig: AgentSessionConfig,
    launchContext: AgentLaunchContext,
  ): Promise<void> {
    if (
      Object.keys(stripInternalPaseoMcpServer(launchConfig).mcpServers ?? {}).length === 0 ||
      session.capabilities.supportsMcpServers === true
    ) {
      return;
    }
    await this.closeUnregisteredSession(session);
    throw this.unsupportedMcpError(launchConfig, launchContext);
  }

  private unsupportedMcpError(config: AgentSessionConfig, context: AgentLaunchContext): Error {
    const owners = [...new Set(Object.values(context.mcpServerOwners ?? {}))];
    const source = owners.length ? ` (plugin ${owners.join(", ")})` : "";
    return new Error(`Provider '${config.provider}' does not support MCP servers${source}`);
  }

  private async initializeAgentTimelineForRegister(params: {
    agentId: string;
    now: Date;
    options:
      | {
          timeline?: AgentTimelineItem[];
          timelineRows?: AgentTimelineRow[];
          timelineNextSeq?: number;
          persistence?: AgentPersistenceHandle;
          createdAt?: Date;
          updatedAt?: Date;
          portedTimeline?: AgentTimelineRow[];
        }
      | undefined;
  }): Promise<{ durableTimelineHasRows: boolean }> {
    const { agentId, now, options } = params;
    const explicitTimelineSeed = buildExplicitTimelineSeedForRegister(now, options);
    // A loading agent never leaves a snapshot behind: once it runs, a later snapshot would be stale.
    if (explicitTimelineSeed || !(await this.restoreTimelineSnapshot(agentId))) {
      if (this.paseoHome) await discardTimelineSnapshot(this.paseoHome, agentId).catch(() => {});
    }
    const timelineAlreadyPrimed = this.timelineStore.has(agentId);
    const shouldSeedFromDurable =
      !explicitTimelineSeed && !this.timelineStore.has(agentId) && this.durableTimelineStore;
    const durableTimelineSeed = shouldSeedFromDurable
      ? await this.loadCommittedTimelineSeed(agentId, now)
      : null;
    const {
      seed: timelineSeed,
      hasRows: durableTimelineHasRows,
      portedRows,
    } = resolveRegistrationTimelineSeed({
      now,
      explicit: explicitTimelineSeed,
      durable: durableTimelineSeed,
      portedTimeline: options?.portedTimeline,
      timelineAlreadyPrimed,
    });
    if (timelineSeed || !this.timelineStore.has(agentId)) {
      this.timelineStore.initialize(agentId, timelineSeed ?? { timestamp: now.toISOString() });
    }
    if (portedRows) {
      this.enqueueDurableTimelineBulkInsert(agentId, portedRows);
    }
    if (options?.timelineRows?.length) {
      this.enqueueDurableTimelineBulkInsert(agentId, options.timelineRows);
    }
    return { durableTimelineHasRows };
  }

  private buildManagedAgentForRegister(params: {
    resolvedAgentId: string;
    session: AgentSession;
    config: AgentSessionConfig;
    effectiveOptions: ProviderOptions;
    now: Date;
    durableTimelineHasRows: boolean;
    background: boolean;
    notifyUser?: boolean;
    options:
      | {
          createdAt?: Date;
          updatedAt?: Date;
          lastUserMessageAt?: Date | null;
          labels?: Record<string, string>;
          metadata?: AgentMetadata;
          historyPrimed?: boolean;
          lastUsage?: AgentUsage;
          lastError?: string;
          attention?: AttentionState;
          persistence?: AgentPersistenceHandle;
          workspaceId?: string;
          modelRouterId?: string | null;
          owner?: AgentOwner;
          migratedFrom?: StoredAgentRecord["migratedFrom"];
          migratedTo?: StoredAgentRecord["migratedTo"];
          portedTimeline?: AgentTimelineRow[];
          goal?: AgentGoal;
          idleTimeoutMs?: number;
          launchEnv?: Record<string, string>;
          /** True while a ported record's provider session has never started; see ManagedAgentBase. */
          pendingPortedImages?: boolean;
        }
      | undefined;
  }): ActiveManagedAgent {
    const {
      resolvedAgentId,
      session,
      config,
      effectiveOptions,
      now,
      durableTimelineHasRows,
      options,
    } = params;
    return {
      id: resolvedAgentId,
      provider: config.provider,
      cwd: config.cwd,
      workspaceId: options?.workspaceId,
      modelRouterId: options?.modelRouterId,
      owner: options?.owner,
      launchEnv: options?.launchEnv,
      session,
      capabilities: session.capabilities,
      config,
      // What the session opened with. Provider defaults edited later reach it when it next opens.
      effectiveOptions,
      runtimeInfo: undefined,
      lifecycle: "initializing",
      createdAt: options?.createdAt ?? now,
      updatedAt: options?.updatedAt ?? now,
      availableModes: [],
      currentModeId: null,
      pendingPermissions: new Map<string, AgentPermissionRequest>(),
      bufferedPermissionResolutions: new Map(),
      inFlightPermissionResponses: new Set(),
      pendingReplacement: false,
      activeForegroundTurnId: null,
      activeTurnId: null,
      activeTurnStartedAt: null,
      foregroundTurnWaiters: new Set<ForegroundTurnWaiter>(),
      finalizedForegroundTurnIds: new Set<string>(),
      unsubscribeSession: null,
      persistence: normalizePersistenceForConfig(
        this.resolveRegisteredPersistence(session, options?.persistence),
        config,
      ),
      historyPrimed: options?.historyPrimed ?? durableTimelineHasRows,
      lastUserMessageAt: options?.lastUserMessageAt ?? null,
      lastUsage: options?.lastUsage,
      lastError: options?.lastError,
      attention: resolveInitialAttention(options?.attention),
      internal: config.internal ?? false,
      background: params.background,
      notifyUser: params.notifyUser,
      ...agentEntityData(options),
      ...automationIdleTimeoutField(options),
      ...buildPortedAgentState(options),
    } as ActiveManagedAgent;
  }

  private async loadCommittedTimelineSeed(
    agentId: string,
    now: Date,
  ): Promise<SeedAgentTimelineOptions> {
    if (!this.durableTimelineStore) {
      return { timestamp: now.toISOString() };
    }
    return {
      nextSeq: (await this.durableTimelineStore.getLatestCommittedSeq(agentId)) + 1,
      timestamp: now.toISOString(),
    };
  }

  private prepareAgentForClosure(
    agent: LiveManagedAgent,
    cancelReason: string,
  ): ManagedAgentClosed {
    this.agentStreamCoalescer.flushAndDiscard(agent.id);
    this.agents.delete(agent.id);
    this.previousStatuses.delete(agent.id);
    if (agent.unsubscribeSession) {
      agent.unsubscribeSession();
      agent.unsubscribeSession = null;
    }
    this.runs.cancelWaiters(agent, (turnId) => ({
      type: "turn_canceled",
      provider: agent.provider,
      reason: cancelReason,
      turnId,
    }));
    this.runs.clearAgentRun(agent.id);
    return {
      ...agent,
      lifecycle: "closed",
      session: null,
      activeForegroundTurnId: null,
      activeTurnId: null,
      activeTurnStartedAt: null,
      pendingPermissions: new Map(),
      bufferedPermissionResolutions: new Map(),
      inFlightPermissionResponses: new Set(),
      pendingReplacement: false,
      foregroundTurnWaiters: new Set(),
      finalizedForegroundTurnIds: new Set(),
      unsubscribeSession: null,
    };
  }

  private discardRetainedAgentState(agentId: string): void {
    this.timelineStore.delete(agentId);
    this.cursorRulesDelivered.delete(agentId);
    this.paseoToolPolicies.delete(agentId);
    this.detachPluginTools(agentId);
    for (const event of this.providerSubagents.deleteParent(agentId)) {
      this.dispatch({ type: "provider_subagent", event });
    }
    this.clearProviderBackgroundWork(agentId);
  }

  private emitClosedAgent(agent: ManagedAgentClosed, options?: { persist?: boolean }): void {
    this.emitState(agent, options);
    if (!agent.internal) {
      this.pluginLifecycle?.emit("agent.close.after", {
        agent: describeHookAgent({ ...agent, title: agent.config.title }),
      });
    }
    this.fireObservedLifecycleHook(agent, "SessionEnd");
  }

  private sessionHookAgentContext(
    agent: Pick<ManagedAgent, "id" | "provider" | "cwd" | "workspaceId" | "internal">,
  ): SessionHookAgentContext | null {
    if (agent.internal || !this.sessionHooks) return null;
    return {
      agentId: agent.id,
      workspaceId: agent.workspaceId ?? null,
      provider: agent.provider,
      cwd: agent.cwd,
    };
  }

  private deliversNativeSessionHooks(provider: AgentProvider): boolean {
    return this.clients.get(provider)?.capabilities.supportsNativeSessionHooks === true;
  }

  private fireObservedSessionStartIfInteractive(
    agent: Pick<ManagedAgent, "id" | "provider" | "cwd" | "workspaceId" | "internal">,
    session: AgentSession,
  ): void {
    if (this.historySessions.has(session)) return;
    this.fireObservedLifecycleHook(agent, "SessionStart");
  }

  private fireObservedLifecycleHook(
    agent: Pick<ManagedAgent, "id" | "provider" | "cwd" | "workspaceId" | "internal">,
    event: Extract<SessionHookEvent, "SessionStart" | "SessionEnd">,
  ): void {
    const context = this.sessionHookAgentContext(agent);
    if (!context || this.deliversNativeSessionHooks(agent.provider)) return;
    void this.sessionHooks?.runObserved({ event, agent: context });
  }

  private fireObservedStreamHook(agent: LiveManagedAgent, event: AgentStreamEvent): void {
    const context = this.sessionHookAgentContext(agent);
    if (!context || this.deliversNativeSessionHooks(agent.provider)) return;
    if (event.type === "turn_failed" && event.code === "session_hook_blocked") return;
    const observed = observedHookFromStreamEvent(event);
    if (!observed) return;
    void this.sessionHooks?.runObserved({
      event: observed.event,
      agent: context,
      matchValue: observed.matchValue,
      extra: observed.extra,
    });
  }

  private async blockObservedPromptIfHooked(
    agent: ActiveManagedAgent,
    prompt: AgentPromptInput,
    options?: AgentRunOptions,
  ): Promise<string | null> {
    const context = this.sessionHookAgentContext(agent);
    if (!context || this.deliversNativeSessionHooks(agent.provider)) return null;
    const result = await this.sessionHooks?.runObserved({
      event: "UserPromptSubmit",
      agent: context,
      extra: { prompt: promptTextFromBlocks(prompt, options?.submittedPromptText) },
    });
    if (!result?.blocked) return null;
    return result.reason ?? "A session hook blocked this prompt";
  }

  private subscribeToSession(agent: ActiveManagedAgent): void {
    if (agent.unsubscribeSession) {
      return;
    }
    const agentId = agent.id;
    const unsubscribe = agent.session.subscribe((event: AgentStreamEvent) => {
      this.enqueueSessionEvent(agentId, event);
    });
    agent.session.observeSessionTitle?.((title) => {
      const handler = this.observedSessionTitleHandler;
      if (!handler) {
        return;
      }
      try {
        handler({ agentId, title });
      } catch (error) {
        this.logger.warn({ err: error, agentId }, "Failed to apply the provider session title");
      }
    });
    agent.unsubscribeSession = unsubscribe;
  }

  /**
   * The provider can already have its generated title before the title listener
   * is attached. A title that is only the one this session was opened with is
   * left for a later rename; anything else is the name the sidebar should show.
   */
  private reportProviderSessionTitle(agent: ActiveManagedAgent): void {
    const reported = agent.session.describePersistence()?.metadata?.title;
    if (typeof reported !== "string") return;
    const title = reported.trim();
    if (!title) return;
    const openedWith = agent.config.title?.trim() ?? "";
    if (openedWith.length > 0 && title === openedWith) return;
    const handler = this.observedSessionTitleHandler;
    if (!handler) return;
    try {
      handler({ agentId: agent.id, title });
    } catch (error) {
      this.logger.warn(
        { err: error, agentId: agent.id },
        "Failed to apply the provider session title",
      );
    }
  }

  private enqueueSessionEvent(agentId: string, event: AgentStreamEvent): void {
    this.logger.trace(
      {
        agentId,
        provider: event.provider,
        sessionId: this.agents.get(agentId)?.persistence?.sessionId ?? undefined,
        turnId: getAgentStreamEventTurnId(event),
        event,
      },
      "agent.manager.enqueue",
    );
    const steerBarrier = this.steerEventBarriers.get(agentId);
    if (steerBarrier) {
      steerBarrier.events.push(event);
      return;
    }
    const pendingRun = this.runs.getPendingRun(agentId);
    if (pendingRun?.start.status === "pending") {
      pendingRun.stagedEvents.push(event);
      return;
    }
    const previous = this.sessionEventTails.get(agentId) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        const current = this.agents.get(agentId);
        if (!current) {
          return;
        }
        if (current.session == null) {
          return;
        }
        this.logger.trace(
          {
            agentId,
            provider: event.provider,
            sessionId: current.persistence?.sessionId ?? undefined,
            turnId: getAgentStreamEventTurnId(event),
            event,
          },
          "agent.manager.dequeue",
        );
        await this.dispatchSessionEvent(current, event);
        return;
      })
      .catch((err) => {
        this.logger.error(
          { err, agentId, eventType: event.type },
          "Failed to process session event",
        );
      });

    this.sessionEventTails.set(agentId, next);
    this.trackBackgroundTask(next);
    void next.finally(() => {
      if (this.sessionEventTails.get(agentId) === next) {
        this.sessionEventTails.delete(agentId);
      }
    });
  }

  /**
   * Provider mutations may synchronously emit config events that are processed through the
   * asynchronous session queue. Apply those events before committing the mutation's explicit
   * manager state so call order remains authoritative.
   */
  private async drainSessionEvents(agentId: string): Promise<void> {
    while (true) {
      const tail = this.sessionEventTails.get(agentId);
      if (!tail) {
        return;
      }
      await tail;
      if (this.sessionEventTails.get(agentId) === tail) {
        return;
      }
    }
  }

  private async dispatchSessionEvent(
    agent: ActiveManagedAgent,
    event: AgentStreamEvent,
  ): Promise<void> {
    if (event.type === "provider_subagent") {
      const update = this.providerSubagents.apply(agent.id, event.provider, event.event);
      this.dispatch({ type: "provider_subagent", event: update });
      return;
    }
    if (event.type === "background_work") {
      const items =
        event.items === null
          ? this.backgroundWork.clear(agent.id)
          : this.backgroundWork.apply(agent.id, event.items);
      this.publishBackgroundWork(agent.id, items);
      return;
    }
    // Resolve notice and terminal membership before selecting the foreground run's waiters.
    // Claude clears its active turn before it notifies the terminal event, so that event arrives
    // without a turnId. Matched raw, it reached no waiter: runAgent never returned, and every
    // structured generation (chat titles, next message suggestions) kept its request pending and
    // its provider process alive (49 leaked `claude` processes, ~12 GB, in one afternoon).
    if (
      (event.type === "timeline" && event.item.type === "notification") ||
      isTurnTerminalEvent(event)
    ) {
      event = attachManagedTurnIdentity(agent, event, false).event;
    }
    const turnId = getAgentStreamEventTurnId(event);
    const matchingWaiters = this.runs.getMatchingWaiters(agent, turnId);
    this.logger.trace(
      {
        agentId: agent.id,
        provider: event.provider,
        sessionId: agent.persistence?.sessionId ?? undefined,
        turnId,
        matchingWaiterCount: matchingWaiters.length,
        event,
      },
      "agent.manager.dispatch_session_event",
    );

    const shouldNotifyWaiters = await this.handleStreamEvent(agent, event);

    if (!shouldNotifyWaiters) {
      return;
    }

    this.runs.notifyWaiters(matchingWaiters, event, {
      terminal: isTurnTerminalEvent(event),
    });
    this.logger.trace(
      {
        agentId: agent.id,
        provider: event.provider,
        sessionId: agent.persistence?.sessionId ?? undefined,
        turnId,
        notifiedWaiterCount: matchingWaiters.length,
        terminal: isTurnTerminalEvent(event),
        event,
      },
      "agent.manager.notify_waiters",
    );
  }

  private async resolveInitialPersistedTitle(
    agentId: string,
    config: AgentSessionConfig,
    fallbackTitle: string | null,
  ): Promise<string | null> {
    const existing = await this.registry?.get(agentId);
    if (existing) {
      return existing.title ?? null;
    }
    const explicitTitle =
      typeof config.title === "string" && config.title.trim().length > 0
        ? config.title.trim()
        : null;
    return explicitTitle ?? fallbackTitle;
  }

  private async persistSnapshot(
    agent: ManagedAgent,
    options?: { title?: string | null; internal?: boolean },
  ): Promise<void> {
    if (!this.registry) {
      return;
    }
    // Don't persist internal agents - they're ephemeral system tasks
    if (agent.internal) {
      return;
    }
    await this.registry.applySnapshot(agent, options);
  }

  private requireRegistry(): AgentStorage {
    if (!this.registry) {
      throw new Error("Agent storage unavailable");
    }
    return this.registry;
  }

  /**
   * Binds this chat to a model router, or detaches it (null) so it runs on its
   * provider/model alone. The binding is what the client's fallback watchdog
   * reads: unbound chats are never ported by a router.
   */
  setAgentModelRouter(agentId: string, routerId: string | null): void {
    const agent = this.requireSessionAgent(agentId);
    const next = routerId?.trim() ? routerId.trim() : null;
    if ((agent.modelRouterId ?? null) === next) {
      return;
    }
    agent.modelRouterId = next;
    this.touchUpdatedAt(agent);
    this.emitState(agent);
  }

  /**
   * Moves ownership of a loaded chat to another workspace. The cwd is untouched:
   * workspaceId answers "which workspace owns it", not where it runs.
   */
  moveAgentToWorkspace(agentId: string, workspaceId: string): void {
    const agent = this.agents.get(agentId);
    if (!agent) {
      throw new Error(`Agent '${agentId}' is not loaded`);
    }
    if (agent.workspaceId === workspaceId) {
      return;
    }
    agent.workspaceId = workspaceId;
    this.touchUpdatedAt(agent);
    this.emitState(agent);
  }

  private async loadPreviousRowsForPort(
    agentId: string,
    registry: AgentStorage,
  ): Promise<AgentTimelineRow[]> {
    let previousRows: AgentTimelineRow[] = this.timelineStore.has(agentId)
      ? this.timelineStore.getRows(agentId)
      : [];
    if (previousRows.length === 0 && this.durableTimelineStore) {
      try {
        const committed = await this.durableTimelineStore.getCommittedRows(agentId);
        if (committed.length > 0) {
          previousRows = committed.map((row) => row) as AgentTimelineRow[];
        }
      } catch (error) {
        this.logger.warn({ err: error, agentId }, "Failed to read durable timeline before porting");
      }
    }
    if (previousRows.length === 0) {
      const imported = await registry.get(agentId);
      // A record that was itself ported keeps its conversation in
      // `portedTimeline`. Reading it here is what stops a repair of a repaired
      // chat from starting with an empty transcript.
      if (imported && (isCursorImportedRecord(imported) || imported.migratedFrom)) {
        previousRows = this.fetchImportedTimeline(
          agentId,
          (imported.portedTimeline ?? []) as AgentTimelineRow[],
          { limit: 0 },
        ).rows;
      }
    }
    if (previousRows.length === 0) {
      try {
        await this.hydrateTimelineFromProvider(agentId, {
          force: true,
          broadcast: false,
          broadcastTimeline: false,
        });
      } catch (error) {
        this.logger.warn({ err: error, agentId }, "Failed to hydrate timeline before porting");
      }
      previousRows = this.timelineStore.has(agentId) ? this.timelineStore.getRows(agentId) : [];
      if (previousRows.length === 0 && this.durableTimelineStore) {
        try {
          const committed = await this.durableTimelineStore.getCommittedRows(agentId);
          if (committed.length > 0) previousRows = committed as AgentTimelineRow[];
        } catch {
          // ignore
        }
      }
    }
    if (previousRows.length === 0) {
      this.logger.warn(
        { agentId },
        "Porting a chat with no readable transcript; the ported agent starts empty",
      );
    }
    // Cursor history rebuilds a closed chat with the rules and ledger inside the user turns.
    return previousRows.map(stripInjectedFromTimelineRow);
  }

  async swapProvider(
    agentId: string,
    targetProvider: string,
    targetModel: string | null,
    options?: {
      archivePrevious?: boolean;
      force?: boolean;
      /** Router binding for the ported chat; omitted/null detaches it. */
      modelRouterId?: string | null;
    },
  ): Promise<{ newAgentId: string; previousAgentId: string }> {
    const registry = this.requireRegistry();
    let previousRows: AgentTimelineRow[] = await this.loadPreviousRowsForPort(agentId, registry);
    const previousItems = previousRows.map((row) => row.item);
    const existing = await registry.get(agentId);
    const portedAt = new Date().toISOString();
    const portedRows = buildPortedTimelineRows({
      previousRows,
      fromProvider: existing?.provider,
      toProvider: targetProvider,
      portedAt,
    });
    const result = await swapAgentProvider({
      storage: registry,
      agentId,
      targetProvider,
      targetModel,
      previousItems,
      portedTimeline: portedRows,
      archivePrevious: options?.archivePrevious,
      force: options?.force,
      modelRouterId: options?.modelRouterId ?? null,
      logger: this.logger,
    });
    this.timelineStore.initialize(result.newAgentId, {
      rows: portedRows,
      nextSeq: portedRows.length + 1,
      timestamp: portedAt,
    });
    // The durable store is what the client reads for history, so seeding only
    // the in-memory store leaves the ported agent looking empty in the UI.
    if (this.durableTimelineStore && portedRows.length > 0) {
      try {
        await this.durableTimelineStore.bulkInsert(result.newAgentId, portedRows);
      } catch (error) {
        this.logger.error(
          { err: error, agentId: result.newAgentId, rowCount: portedRows.length },
          "Failed to seed durable timeline for ported agent",
        );
      }
    }
    return result;
  }

  /**
   * Provider-side mode switches (ACP current_mode_update, in-session
   * commands, permission-driven transitions) must land in config.modeId too â€”
   * reloadAgentSession and the persisted record derive the resumed session's
   * mode from it, so leaving it stale silently downgrades the mode on resume.
   */
  private applyObservedMode(agent: ActiveManagedAgent, modeId: string | null): void {
    agent.currentModeId = modeId;
    if (modeId != null) {
      agent.config.modeId = modeId;
    }
  }

  private async refreshSessionState(
    agent: ActiveManagedAgent,
    options?: { emit?: boolean },
  ): Promise<void> {
    try {
      const modes = await agent.session.getAvailableModes();
      agent.availableModes = modes;
    } catch {
      agent.availableModes = [];
    }

    try {
      this.applyObservedMode(agent, await agent.session.getCurrentMode());
    } catch {
      agent.currentModeId = null;
    }

    try {
      const pending = agent.session.getPendingPermissions();
      agent.pendingPermissions = new Map(pending.map((request) => [request.id, request]));
    } catch {
      agent.pendingPermissions.clear();
    }

    this.syncControls(agent);
    await this.refreshRuntimeInfo(agent, options);
  }

  private async refreshRuntimeInfo(
    agent: ActiveManagedAgent,
    options?: { emit?: boolean },
  ): Promise<void> {
    try {
      const newInfo = await agent.session.getRuntimeInfo();
      const changed =
        newInfo.model !== agent.runtimeInfo?.model ||
        newInfo.thinkingOptionId !== agent.runtimeInfo?.thinkingOptionId ||
        newInfo.sessionId !== agent.runtimeInfo?.sessionId ||
        newInfo.modeId !== agent.runtimeInfo?.modeId;
      agent.runtimeInfo = newInfo;
      if (!agent.persistence && newInfo.sessionId) {
        agent.persistence = normalizePersistenceForConfig(
          { provider: agent.provider, sessionId: newInfo.sessionId },
          agent.config,
        );
      }
      // Emit state if runtimeInfo changed so clients get the updated model
      if (changed && options?.emit !== false) {
        this.emitState(agent);
      }
    } catch {
      // Keep existing runtimeInfo if refresh fails.
    }
  }

  private async hydrateTimelineFromLegacyProviderHistory(
    agent: ActiveManagedAgent,
    options?: HydrateTimelineOptions,
  ): Promise<void> {
    if (agent.historyPrimed && !options?.force) {
      return;
    }

    const broadcast = options?.broadcast ?? false;
    const broadcastTimeline = options?.broadcastTimeline ?? broadcast;

    if (options?.force) {
      await this.forceHydrateTimelineFromLegacyProviderHistory(
        agent,
        typeof broadcast === "function" ? broadcast() : broadcast,
        typeof broadcastTimeline === "function" ? broadcastTimeline() : broadcastTimeline,
      );
      return;
    }

    await this.primeTimelineFromLegacyProviderHistory(agent, broadcast);
  }

  private async forceHydrateTimelineFromLegacyProviderHistory(
    agent: ActiveManagedAgent,
    broadcast: boolean,
    broadcastTimeline: boolean,
  ): Promise<void> {
    const historyEvents: Extract<AgentStreamEvent, { type: "timeline" }>[] = [];
    const providerSubagentEvents: Extract<AgentStreamEvent, { type: "provider_subagent" }>[] = [];
    for await (const rawEvent of agent.session.streamHistory()) {
      const event = limitAgentStreamEventContent(rawEvent);
      if (event.type === "timeline") {
        for (const item of projectAgentMessages(event.item)) {
          if (item.type === "user_message" && item.text.trim().length === 0) continue;
          historyEvents.push({ ...event, item });
        }
      } else if (event.type === "provider_subagent") {
        providerSubagentEvents.push(event);
      }
    }

    this.agentStreamCoalescer.flushAndDiscard(agent.id);
    await this.deleteCommittedTimeline(agent.id);
    this.timelineStore.delete(agent.id);
    this.timelineStore.initialize(agent.id, { timestamp: new Date().toISOString() });
    agent.historyPrimed = true;

    for (const event of this.providerSubagents.deleteParent(agent.id)) {
      if (broadcast) {
        this.dispatch({ type: "provider_subagent", event });
      }
    }
    for (const event of providerSubagentEvents) {
      const update = this.providerSubagents.apply(agent.id, event.provider, event.event);
      if (broadcast) {
        this.dispatch({ type: "provider_subagent", event: update });
      }
    }
    for (const event of historyEvents) {
      const row = this.recordTimeline(
        agent.id,
        event.item,
        event.timestamp ? { timestamp: event.timestamp } : undefined,
      );
      if (broadcastTimeline) {
        this.dispatchStream(agent.id, event, {
          seq: row.seq,
          epoch: this.timelineStore.getEpoch(agent.id),
          timestamp: row.timestamp,
        });
      }
    }
    this.materializeTaskWorkers(agent, { broadcast });
    this.touchUpdatedAt(agent);
    this.emitState(agent);
  }

  private async primeTimelineFromLegacyProviderHistory(
    agent: ActiveManagedAgent,
    broadcast: boolean | (() => boolean),
    history:
      | AsyncIterable<AgentStreamEvent>
      | Iterable<AgentStreamEvent> = agent.session.streamHistory(),
  ): Promise<void> {
    const deferredBroadcast = typeof broadcast === "function";
    const historyEvents: Extract<AgentStreamEvent, { type: "timeline" }>[] = [];
    const historySubagentEvents: Extract<AgentStreamEvent, { type: "provider_subagent" }>[] = [];
    agent.historyPrimed = false;
    try {
      // Collect the whole replay before touching either store. A stream that fails
      // halfway then leaves the committed timeline as it was, instead of a partial
      // copy the next attempt would append to.
      for await (const rawEvent of history) {
        const event = limitAgentStreamEventContent(rawEvent);
        if (event.type === "provider_subagent") {
          historySubagentEvents.push(event);
          continue;
        }
        if (event.type !== "timeline") {
          continue;
        }
        for (const item of projectAgentMessages(event.item)) {
          historyEvents.push({ ...event, item });
        }
      }
    } catch (error) {
      this.logger.warn({ err: error, agentId: agent.id }, "Failed to hydrate provider history");
      throw error;
    }

    // The replay is the timeline, so drop the rows a previous hydration committed.
    // Keeping them would leave getTimelineRows reading one copy per hydration.
    await this.deleteCommittedTimeline(agent.id);

    const timelineEvents: Array<{
      event: Extract<AgentStreamEvent, { type: "timeline" }>;
      row: AgentTimelineRow;
    }> = [];
    const providerSubagentEvents: AgentManagerEvent[] = [];
    for (const event of historySubagentEvents) {
      const update = this.providerSubagents.apply(agent.id, event.provider, event.event);
      const managerEvent: AgentManagerEvent = { type: "provider_subagent", event: update };
      if (deferredBroadcast) {
        providerSubagentEvents.push(managerEvent);
      } else if (broadcast) {
        this.dispatch(managerEvent);
      }
    }
    for (const event of historyEvents) {
      const row = this.recordTimeline(
        agent.id,
        event.item,
        event.timestamp ? { timestamp: event.timestamp } : undefined,
      );
      if (deferredBroadcast) {
        timelineEvents.push({ event, row });
      } else if (broadcast) {
        this.dispatchStream(agent.id, event, {
          seq: row.seq,
          epoch: this.timelineStore.getEpoch(agent.id),
          timestamp: row.timestamp,
        });
      }
    }
    agent.historyPrimed = true;
    const broadcastNow = typeof broadcast === "boolean" ? broadcast : broadcast();
    this.materializeTaskWorkers(agent, { broadcast: broadcastNow });

    if (!broadcastNow || typeof broadcast !== "function") {
      return;
    }
    for (const event of providerSubagentEvents) {
      this.dispatch(event);
    }
    for (const { event, row } of timelineEvents) {
      this.dispatchStream(agent.id, event, {
        seq: row.seq,
        epoch: this.timelineStore.getEpoch(agent.id),
        timestamp: row.timestamp,
      });
    }
  }

  private notifyForegroundTurnWaiters(agentId: string, event: AgentStreamEvent): void {
    const turnId = getAgentStreamEventTurnId(event);
    if (turnId == null) {
      return;
    }

    const agent = this.agents.get(agentId);
    if (!agent) {
      return;
    }

    this.runs.notifyAgentWaiters(agent, event);
    this.logger.trace(
      {
        agentId,
        provider: event.provider,
        sessionId: agent.persistence?.sessionId ?? undefined,
        turnId,
        event,
      },
      "agent.manager.notify_waiters.coalesced",
    );
  }

  private async handleStreamEvent(
    agent: ActiveManagedAgent,
    event: AgentStreamEvent,
    options?: HandleStreamEventOptions,
  ): Promise<boolean> {
    event = limitAgentStreamEventContent(event);
    const identified = attachManagedTurnIdentity(agent, event, options?.fromHistory === true);
    event = identified.event;
    const eventTurnId = identified.turnId;
    const isForegroundEvent = agent.activeForegroundTurnId === eventTurnId;
    this.traceHandleStreamEventStart(agent, event, eventTurnId, isForegroundEvent);
    if (
      eventTurnId &&
      isTurnTerminalEvent(event) &&
      this.runs.hasFinalizedTurn(agent, eventTurnId) &&
      this.runs.getTurnId(agent.id) !== eventTurnId
    ) {
      return false;
    }

    // Only update timestamp for live events, not history replay
    if (!options?.fromHistory) {
      this.touchUpdatedAt(agent);
      if (this.agentStreamCoalescer.handle(agent.id, event)) {
        this.traceCoalescerBuffered(agent, event, eventTurnId);
        return false;
      }
      this.agentStreamCoalescer.flushFor(agent.id);
    }

    let terminalDisposition: ActiveTurnTerminalDisposition = "untracked";
    if (isTurnTerminalEvent(event)) {
      terminalDisposition = this.applyActiveTurnTerminal(
        agent,
        eventTurnId,
        options?.fromHistory === true,
      );
    }

    const flags: StreamEventFlags = { shouldDispatchEvent: true, shouldNotifyWaiters: true };

    const dispatchPromise = this.dispatchStreamEventByType({
      agent,
      event,
      options,
      isForegroundEvent,
      eventTurnId,
      terminalDisposition,
      flags,
    });
    if (dispatchPromise) {
      await dispatchPromise;
    }

    if (!options?.fromHistory) {
      if (isTurnTerminalEvent(event)) {
        this.runs.settleTerminalRun(agent.id, eventTurnId);
        if (isForegroundEvent) {
          this.finalizeForegroundTurn(agent, eventTurnId);
          if (event.type === "turn_completed") {
            void this.afterCompletedForegroundTurn(agent);
          }
        } else if (terminalDisposition !== "stale" && !agent.activeForegroundTurnId) {
          // Publish autonomous readiness only after the tracked run has settled.
          this.emitState(agent);
        }
      }

      if (flags.shouldDispatchEvent) {
        this.dispatchStream(agent.id, event, { timestamp: new Date().toISOString() });
      }
    }

    this.traceHandleStreamEventEnd(agent, event, eventTurnId, flags);

    return flags.shouldNotifyWaiters;
  }

  private traceHandleStreamEventStart(
    agent: ActiveManagedAgent,
    event: AgentStreamEvent,
    turnId: string | undefined,
    isForegroundEvent: boolean,
  ): void {
    this.logger.trace(
      {
        agentId: agent.id,
        provider: event.provider,
        sessionId: agent.persistence?.sessionId ?? undefined,
        turnId,
        lifecycle: agent.lifecycle,
        activeForegroundTurnId: agent.activeForegroundTurnId,
        isForegroundEvent,
        event,
      },
      "agent.manager.handle_stream_event.start",
    );
  }

  private traceCoalescerBuffered(
    agent: ActiveManagedAgent,
    event: AgentStreamEvent,
    turnId: string | undefined,
  ): void {
    this.logger.trace(
      {
        agentId: agent.id,
        provider: event.provider,
        sessionId: agent.persistence?.sessionId ?? undefined,
        turnId,
        event,
      },
      "agent.manager.coalescer.buffer",
    );
  }

  private traceHandleStreamEventEnd(
    agent: ActiveManagedAgent,
    event: AgentStreamEvent,
    turnId: string | undefined,
    flags: StreamEventFlags,
  ): void {
    this.logger.trace(
      {
        agentId: agent.id,
        provider: event.provider,
        sessionId: agent.persistence?.sessionId ?? undefined,
        turnId,
        lifecycle: agent.lifecycle,
        activeForegroundTurnId: agent.activeForegroundTurnId,
        shouldDispatchEvent: flags.shouldDispatchEvent,
        shouldNotifyWaiters: flags.shouldNotifyWaiters,
        event,
      },
      "agent.manager.handle_stream_event.end",
    );
  }

  private onStreamOptionsChanged(params: {
    agent: ActiveManagedAgent;
    patch: ProviderOptionsPatch;
    flags: StreamEventFlags;
  }): void {
    const { agent, patch, flags } = params;
    this.storeOptionsPatch({ agent, patch });
    this.updateEffectiveOptions({ agent, sent: {}, reported: patch });
    flags.shouldDispatchEvent = false;
    this.emitState(agent);
  }

  private dispatchStreamEventByType(params: {
    agent: ActiveManagedAgent;
    event: AgentStreamEvent;
    options: HandleStreamEventOptions | undefined;
    isForegroundEvent: boolean;
    eventTurnId: string | undefined;
    terminalDisposition: ActiveTurnTerminalDisposition;
    flags: StreamEventFlags;
  }): Promise<void> | undefined {
    const { agent, event, options, isForegroundEvent, eventTurnId, terminalDisposition, flags } =
      params;
    agent.lastProviderEventAt = Date.now();
    switch (event.type) {
      case "thread_started":
        this.onStreamThreadStarted(agent);
        return undefined;
      case "usage_updated":
        agent.lastUsage = event.usage;
        this.emitState(agent);
        return undefined;
      case "mode_changed":
        this.applyObservedMode(agent, event.currentModeId);
        agent.availableModes = event.availableModes;
        if (agent.runtimeInfo) {
          agent.runtimeInfo = { ...agent.runtimeInfo, modeId: event.currentModeId };
        }
        flags.shouldDispatchEvent = false;
        this.emitState(agent);
        return undefined;
      case "model_changed":
        agent.runtimeInfo = event.runtimeInfo;
        if (!agent.persistence && event.runtimeInfo.sessionId) {
          agent.persistence = normalizePersistenceForConfig(
            { provider: agent.provider, sessionId: event.runtimeInfo.sessionId },
            agent.config,
          );
        }
        this.applyObservedMode(agent, event.runtimeInfo.modeId ?? agent.currentModeId);
        flags.shouldDispatchEvent = false;
        this.emitState(agent);
        return undefined;
      case "thinking_option_changed":
        agent.config.thinkingOptionId = event.thinkingOptionId ?? undefined;
        if (agent.runtimeInfo) {
          agent.runtimeInfo = {
            ...agent.runtimeInfo,
            thinkingOptionId: event.thinkingOptionId,
          };
        }
        flags.shouldDispatchEvent = false;
        this.emitState(agent);
        return undefined;
      case "options_changed":
        this.onStreamOptionsChanged({ agent, patch: event.patch, flags });
        return undefined;
      case "timeline":
        return this.onStreamTimelineEvent({ agent, event, options, flags });
      case "turn_completed":
        this.onStreamTurnCompleted({
          agent,
          event,
          eventTurnId,
          isForegroundEvent,
          terminalDisposition,
        });
        return this.writeBackFinishedCursorImportTurn({
          agent,
          options,
          eventTurnId,
          terminalDisposition,
        });
      case "turn_failed":
        return this.onStreamTurnFailed({
          agent,
          event,
          eventTurnId,
          isForegroundEvent,
          terminalDisposition,
          options,
        });
      case "turn_canceled":
        this.onStreamTurnCanceled({
          agent,
          event,
          eventTurnId,
          isForegroundEvent,
          terminalDisposition,
          options,
        });
        return undefined;
      case "turn_started":
        this.onStreamTurnStarted({ agent, eventTurnId, isForegroundEvent, flags });
        return undefined;
      case "permission_requested":
        this.onStreamPermissionRequested(agent, event);
        return undefined;
      case "permission_resolved":
        this.onStreamPermissionResolved({ agent, event, options, flags });
        return undefined;
      default:
        return undefined;
    }
  }

  private onStreamThreadStarted(agent: ActiveManagedAgent): void {
    const previousSessionId = agent.persistence?.sessionId ?? null;
    this.refreshSessionPersistence(agent);
    if (agent.persistence?.sessionId !== previousSessionId) {
      this.emitState(agent);
    }
    void this.refreshRuntimeInfo(agent);
  }

  private refreshSessionPersistence(agent: ActiveManagedAgent): void {
    const handle = agent.session.describePersistence();
    if (handle) {
      agent.persistence = normalizePersistenceForConfig(handle, agent.config);
    }
  }

  private async onStreamTimelineEvent(params: {
    agent: ActiveManagedAgent;
    event: Extract<AgentStreamEvent, { type: "timeline" }>;
    options: { fromHistory?: boolean } | undefined;
    flags: StreamEventFlags;
  }): Promise<void> {
    const { agent, event, options, flags } = params;

    flags.shouldDispatchEvent = false;
    flags.shouldNotifyWaiters = false;
    for (const item of projectAgentMessages(event.item)) {
      // Daemon workflow instructions are tagged <paseo-workflow> and stripped before
      // display; a user_message that becomes empty after stripping is internal and
      // must not show up as a chat bubble.
      if (item.type === "user_message" && item.text.trim().length === 0) continue;
      if (
        item.type === "user_message" &&
        item.clientMessageId &&
        this.reconcileSubmittedPromptEcho(agent, item, event.turnId)
      )
        continue;

      if (options?.fromHistory) {
        this.recordTimeline(
          agent.id,
          item,
          event.timestamp ? { timestamp: event.timestamp } : undefined,
        );
        continue;
      }

      this.recordAndDispatchTimelineItem(
        agent.id,
        item,
        event.provider,
        event.turnId,
        undefined,
        event.transient === true,
      );
      this.ingestAcpCreatePlan(agent, item);
      if (item.type === "user_message") {
        agent.lastUserMessageAt = new Date();
        this.emitState(agent);
      }
      flags.shouldNotifyWaiters = true;
    }
  }

  private ingestAcpCreatePlan(agent: ActiveManagedAgent, item: AgentTimelineItem): void {
    if (item.type !== "tool_call" || item.status !== "completed") return;
    if (item.detail.type !== "plan") return;
    if (item.metadata?.acpCreatePlan !== true) return;
    const workspaceId = agent.workspaceId;
    const paseoHome = this.paseoHome;
    const onPlanUpdate = this.onPlanUpdate;
    if (!workspaceId || !paseoHome || !onPlanUpdate) return;
    const title =
      typeof item.metadata.title === "string" && item.metadata.title.length > 0
        ? item.metadata.title
        : item.name;
    void this.writeAcpCreatePlan({
      agentId: agent.id,
      workspaceId,
      paseoHome,
      title,
      markdown: item.detail.text,
      onPlanUpdate,
    });
  }

  private async writeAcpCreatePlan(input: {
    agentId: string;
    workspaceId: string;
    paseoHome: string;
    title: string;
    markdown: string;
    onPlanUpdate: NonNullable<AgentManagerOptions["onPlanUpdate"]>;
  }): Promise<void> {
    try {
      const saved = await persistAcpCreatePlan({
        paseoHome: input.paseoHome,
        workspaceId: input.workspaceId,
        title: input.title,
        markdown: input.markdown,
      });
      if (!saved) return;
      input.onPlanUpdate({
        workspaceId: input.workspaceId,
        path: saved.absolutePath,
        title: saved.title,
        agentId: input.agentId,
      });
    } catch (error) {
      this.logger.warn({ err: error, agentId: input.agentId }, "Failed to persist ACP Create Plan");
    }
  }

  private onStreamTurnCompleted(params: {
    agent: ActiveManagedAgent;
    event: Extract<AgentStreamEvent, { type: "turn_completed" }>;
    eventTurnId: string | undefined;
    isForegroundEvent: boolean;
    terminalDisposition: ActiveTurnTerminalDisposition;
  }): void {
    const { agent, event, eventTurnId, isForegroundEvent, terminalDisposition } = params;
    this.logger.trace(
      {
        agentId: agent.id,
        provider: agent.provider,
        sessionId: agent.persistence?.sessionId ?? undefined,
        turnId: eventTurnId,
        lifecycle: agent.lifecycle,
        activeForegroundTurnId: agent.activeForegroundTurnId,
      },
      "agent.manager.turn.completed",
    );
    if (terminalDisposition === "stale") return;
    if (this.shouldSuppressGoalFinish(agent, event)) {
      // The goal watcher continues this chat; only the final goal state
      // (complete, paused, stalled) deserves a notification.
      this.suppressFinishedAttention.add(agent.id);
    }
    if (event.usage) {
      agent.lastUsage = { ...agent.lastUsage, ...event.usage };
    }
    // If no usage on turn_completed, keep lastUsage as-is so context window
    // data accumulated during streaming isn't lost when the provider omits
    // it from the completion event.
    agent.lastError = undefined;
    if (
      !isForegroundEvent &&
      !agent.activeForegroundTurnId &&
      agent.lifecycle !== "idle" &&
      !agent.pendingReplacement
    ) {
      (agent as ActiveManagedAgent).lifecycle = "idle";
    }
    void this.refreshRuntimeInfo(agent);
  }

  /**
   * Appends a finished imported Cursor chat to its transcript.
   *
   * History replay and a stale completion are not a run that just finished, so
   * they leave the file alone. Failure and cancellation never reach this method.
   */
  private writeBackFinishedCursorImportTurn(params: {
    agent: ActiveManagedAgent;
    options: HandleStreamEventOptions | undefined;
    eventTurnId: string | undefined;
    terminalDisposition: ActiveTurnTerminalDisposition;
  }): Promise<void> | undefined {
    const { agent, options, eventTurnId, terminalDisposition } = params;
    if (options?.fromHistory === true || terminalDisposition === "stale" || !eventTurnId) {
      return undefined;
    }
    return this.persistFinishedCursorImport(agent, eventTurnId);
  }

  /**
   * After an imported Cursor chat finishes a run, append that run to the
   * original transcript and keep the stored copy of the chat on the same history.
   * Failures here are logged. They must not fail the turn or rewrite the file.
   */
  private async persistFinishedCursorImport(
    agent: ActiveManagedAgent,
    turnId: string,
  ): Promise<void> {
    if (!isCursorImportedRecord(agent)) return;
    const composerId = agent.labels[IMPORT_SOURCE_ID_LABEL]?.trim();
    if (!composerId || !this.timelineStore.has(agent.id)) return;
    const parentComposerId = await this.resolveCursorImportParentComposerId(agent);
    if (parentComposerId === undefined) return;

    try {
      const result = await writeBackFinishedCursorImport({
        outcome: "completed",
        projectsRoot: defaultCursorProjectsRoot(),
        cwd: agent.cwd,
        composerId,
        parentComposerId,
        turnId,
        rows: this.timelineStore.getRows(agent.id),
        existingPortedTimeline: agent.portedTimeline,
      });
      if (result.portedTimeline) {
        agent.portedTimeline = result.portedTimeline;
        await this.persistSnapshot(agent);
      }
      if (result.transcript.status === "failed") {
        this.logger.warn(
          { agentId: agent.id, path: result.transcript.path, error: result.transcript.error },
          "Failed to write the finished run back to the Cursor transcript",
        );
      }
    } catch (error) {
      this.logger.warn(
        { err: error, agentId: agent.id },
        "Failed to write the finished run back to the Cursor transcript",
      );
    }
  }

  /**
   * Subagent transcripts live under the parent composer id. Undefined means
   * the parent id could not be resolved, so the write is skipped instead of
   * creating a second transcript.
   */
  private async resolveCursorImportParentComposerId(
    agent: ActiveManagedAgent,
  ): Promise<string | null | undefined> {
    const labeled = agent.labels[CURSOR_IMPORT_PARENT_SOURCE_ID_LABEL]?.trim();
    if (labeled) return labeled;
    const parentAgentId = getParentAgentIdFromLabels(agent.labels);
    if (!parentAgentId) return null;
    const parent = this.registry ? await this.registry.get(parentAgentId) : null;
    const sourceId = parent?.labels?.[IMPORT_SOURCE_ID_LABEL]?.trim();
    if (!sourceId) {
      this.logger.warn(
        { agentId: agent.id, parentAgentId },
        "Skipped Cursor transcript writeback because the parent chat has no composer id",
      );
      return undefined;
    }
    return sourceId;
  }

  private async onStreamTurnFailed(params: {
    agent: ActiveManagedAgent;
    event: Extract<AgentStreamEvent, { type: "turn_failed" }>;
    eventTurnId: string | undefined;
    isForegroundEvent: boolean;
    terminalDisposition: ActiveTurnTerminalDisposition;
    options: { fromHistory?: boolean } | undefined;
  }): Promise<void> {
    const { agent, event, eventTurnId, isForegroundEvent, terminalDisposition, options } = params;
    this.logger.warn(
      {
        agentId: agent.id,
        provider: agent.provider,
        sessionId: agent.persistence?.sessionId ?? undefined,
        turnId: eventTurnId,
        lifecycle: agent.lifecycle,
        activeForegroundTurnId: agent.activeForegroundTurnId,
        eventTurnId,
        error: event.error,
        code: event.code,
        diagnostic: event.diagnostic,
      },
      "handleStreamEvent: turn_failed",
    );
    if (terminalDisposition === "stale") return;
    if (!isForegroundEvent && !agent.activeForegroundTurnId) {
      agent.lifecycle = "error";
    }
    agent.lastError = event.error;
    this.learnToolSurfaceLimit(agent, event);
    let recovering = false;
    if (!options?.fromHistory) {
      recovering = this.scheduleCrashRecovery(agent, event, eventTurnId, options);
      if (!recovering) {
        this.dropPromptForFailedTurn(agent, eventTurnId);
      }
    }
    if (!recovering) {
      await this.appendSystemErrorTimelineMessage(
        agent,
        event.provider,
        this.formatTurnFailedMessage(event),
        options,
      );
    }
    this.resolvePendingPermissionsForAgent(agent, event.provider, options, "Turn failed");
  }

  /**
   * A model that rejects a request for carrying too many tools names its own
   * ceiling. Remember it so the next request is pruned to fit instead of
   * failing the same way, and so the repair never turns into a fresh session
   * on the same oversized surface.
   */
  private learnToolSurfaceLimit(
    agent: ActiveManagedAgent,
    event: { error?: string | null; code?: string | null; diagnostic?: string | null },
  ): void {
    const limit = parseToolItemLimit({
      error: event.error,
      code: event.code,
      diagnostic: event.diagnostic,
    });
    if (!limit) return;
    const key = `${agent.provider}::${agent.config.model ?? ""}`;
    if (this.toolSurfaceLimits.get(key) === limit) return;
    this.toolSurfaceLimits.set(key, limit);
    this.logger.warn(
      { agentId: agent.id, provider: agent.provider, model: agent.config.model, maxTools: limit },
      "Model rejects requests above a tool-list ceiling; pruning the Paseo tool surface",
    );
  }

  private toolSurfaceLimitFor(provider: string, model: string | null | undefined): number | null {
    return this.toolSurfaceLimits.get(`${provider}::${model ?? ""}`) ?? null;
  }

  private onStreamTurnCanceled(params: {
    agent: ActiveManagedAgent;
    event: Extract<AgentStreamEvent, { type: "turn_canceled" }>;
    eventTurnId: string | undefined;
    isForegroundEvent: boolean;
    terminalDisposition: ActiveTurnTerminalDisposition;
    options:
      | {
          fromHistory?: boolean;
        }
      | undefined;
  }): void {
    const { agent, event, eventTurnId, isForegroundEvent, terminalDisposition, options } = params;
    this.logger.trace(
      {
        agentId: agent.id,
        provider: agent.provider,
        sessionId: agent.persistence?.sessionId ?? undefined,
        turnId: eventTurnId,
        lifecycle: agent.lifecycle,
        activeForegroundTurnId: agent.activeForegroundTurnId,
        eventTurnId,
      },
      "agent.manager.turn.canceled",
    );
    if (terminalDisposition === "stale") return;
    if (!isForegroundEvent && !agent.activeForegroundTurnId && !agent.pendingReplacement) {
      agent.lifecycle = "idle";
    }
    agent.lastError = undefined;
    this.resolvePendingPermissionsForAgent(agent, event.provider, options, "Interrupted");
  }

  private onStreamTurnStarted(params: {
    agent: ActiveManagedAgent;
    eventTurnId: string | undefined;
    isForegroundEvent: boolean;
    flags: StreamEventFlags;
  }): void {
    const { agent, eventTurnId, isForegroundEvent, flags } = params;
    this.logger.trace(
      {
        agentId: agent.id,
        provider: agent.provider,
        sessionId: agent.persistence?.sessionId ?? undefined,
        turnId: eventTurnId,
        lifecycle: agent.lifecycle,
        activeForegroundTurnId: agent.activeForegroundTurnId,
      },
      "agent.manager.turn.started",
    );
    if (isForegroundEvent) {
      flags.shouldDispatchEvent = false;
      flags.shouldNotifyWaiters = false;
      return;
    }
    if (agent.activeForegroundTurnId) {
      flags.shouldDispatchEvent = false;
      flags.shouldNotifyWaiters = false;
      return;
    }
    this.runs.trackAutonomousRun(agent.id, eventTurnId ?? null);
    if (eventTurnId) {
      this.openActiveTurn(agent, eventTurnId, new Date());
    }
    agent.lastError = undefined;
    // Nobody read the agent, so an unread finish stays unread. Clearing it would make every
    // turn the agent starts on its own, such as a reaction to background output, notify again.
    if (agent.attention.requiresAttention && agent.attention.attentionReason === "error") {
      agent.attention = { requiresAttention: false };
    }
    agent.lifecycle = "running";
    // External turns (started in the provider's own client) are real activity.
    // Workspace `statusEnteredAt`, sidebar times and cached directory snapshots
    // all key off `updatedAt`, so leaving it untouched here keeps an actively
    // running chat ranked and dated as if it were still idle.
    this.touchUpdatedAt(agent);
    this.emitState(agent);
  }

  private onStreamPermissionRequested(
    agent: ActiveManagedAgent,
    event: Extract<AgentStreamEvent, { type: "permission_requested" }>,
  ): void {
    const hadPendingPermissions = agent.pendingPermissions.size > 0;
    agent.pendingPermissions.set(event.request.id, event.request);
    this.refreshSessionPersistence(agent);
    const isQuestion = event.request.kind === "question";
    if (raisesAttention(agent) && (isQuestion || !hadPendingPermissions)) {
      // A question always notifies: the agent is blocked until the user
      // answers, even when another permission is already pending.
      this.broadcastAgentAttention(agent, isQuestion ? "question" : "permission");
    }
    this.emitState(agent);
  }

  private onStreamPermissionResolved(params: {
    agent: ActiveManagedAgent;
    event: Extract<AgentStreamEvent, { type: "permission_resolved" }>;
    options: { fromHistory?: boolean } | undefined;
    flags: StreamEventFlags;
  }): void {
    const { agent, event, options, flags } = params;
    agent.pendingPermissions.delete(event.requestId);
    this.refreshSessionPersistence(agent);
    if (!options?.fromHistory && agent.inFlightPermissionResponses.has(event.requestId)) {
      agent.bufferedPermissionResolutions.set(event.requestId, event);
      flags.shouldDispatchEvent = false;
      return;
    }
    this.emitState(agent);
  }

  private takeCallerQuestion(agentId: string, requestId: string): PendingCallerQuestion | null {
    const pending = this.pendingCallerQuestions.get(requestId);
    if (!pending || pending.agentId !== agentId) return null;
    this.pendingCallerQuestions.delete(requestId);
    return pending;
  }

  private resolvePendingPermissionsForAgent(
    agent: ActiveManagedAgent,
    provider: AgentProvider,
    options: { fromHistory?: boolean } | undefined,
    message: string,
  ): void {
    const resolution: AgentPermissionResponse = { behavior: "deny", message };
    for (const [requestId] of agent.pendingPermissions) {
      agent.pendingPermissions.delete(requestId);
      const caller = this.takeCallerQuestion(agent.id, requestId);
      caller?.settle(resolution);
      if (!options?.fromHistory) {
        this.dispatchStream(agent.id, {
          type: "permission_resolved",
          provider,
          requestId,
          resolution,
        });
      }
    }
    for (const [requestId, pending] of this.pendingCallerQuestions) {
      if (pending.agentId !== agent.id) continue;
      this.pendingCallerQuestions.delete(requestId);
      pending.settle(resolution);
    }
  }

  private recordAndDispatchTimelineItem(
    agentId: string,
    item: AgentTimelineItem,
    provider: AgentProvider,
    turnId?: string,
    options?: { providerMessageId?: string },
    transient = false,
  ): AgentStreamEvent {
    const row = transient
      ? { seq: undefined, timestamp: new Date().toISOString() }
      : this.recordTimeline(agentId, item, { ...options, turnId });
    const event: AgentStreamEvent = {
      type: "timeline",
      item,
      provider,
      ...(turnId !== undefined ? { turnId } : {}),
      ...(transient ? { transient: true } : {}),
    };
    this.dispatchStream(agentId, event, {
      ...(row.seq !== undefined ? { seq: row.seq } : {}),
      ...(transient ? {} : { epoch: this.timelineStore.getEpoch(agentId) }),
      timestamp: row.timestamp,
    });
    if (item.type === "tool_call") {
      const managed = this.agents.get(agentId);
      if (managed) this.fireObservedStreamHook(managed, event);
    }

    if (
      item.type === "tool_call" &&
      item.status === "completed" &&
      item.detail?.type === "shell" &&
      commandMayHaveChangedExternalState(item.detail.command)
    ) {
      const agent = this.agents.get(agentId);
      if (agent) {
        this.onWorkspaceStateMayHaveChanged?.({ cwd: agent.cwd });
      }
    }

    // No-op unless this call is a multitask task. Those register on the subagent track.
    if (!transient && item.type === "tool_call") {
      const managed = this.agents.get(agentId);
      if (managed && !managed.internal) {
        this.materializeTaskWorkers(managed);
      }
    }

    return event;
  }

  private recordSubmittedPrompt(
    agent: ActiveManagedAgent,
    prompt: AgentPromptInput,
    clientMessageId: string,
    outcome: "accepted" | "rejected",
    options?: {
      messageId?: string;
      providerMessageId?: string;
      turnId?: string;
      text?: string;
    },
  ): void {
    const items = projectAgentMessages({
      type: "user_message",
      text: options?.text ?? submittedPromptText(prompt),
      clientMessageId,
      ...(options?.messageId ? { messageId: options.messageId } : {}),
      ...submittedPromptMedia(prompt),
    });
    for (const item of items) {
      // Human attempts stay in history on rejection; delivery notifications require acceptance.
      if (outcome === "rejected" && item.type !== "user_message") continue;
      this.recordSubmittedPromptItem(agent, item, options);
    }
  }

  private recordSubmittedPromptItem(
    agent: ActiveManagedAgent,
    item: AgentTimelineItem,
    options?: { providerMessageId?: string; turnId?: string },
  ): void {
    if (
      item.type === "user_message" &&
      item.clientMessageId &&
      this.timelineStore.getSubmittedUserMessage(agent.id, item.clientMessageId)
    )
      return;
    this.touchUpdatedAt(agent);
    if (item.type === "user_message") agent.lastUserMessageAt = new Date();
    this.recordAndDispatchTimelineItem(agent.id, item, agent.provider, options?.turnId, options);
  }

  private reconcileSubmittedPromptEcho(
    agent: ActiveManagedAgent,
    item: Extract<AgentTimelineItem, { type: "user_message" }>,
    turnId?: string,
  ): AgentTimelineRow | null {
    const { clientMessageId, messageId } = item;
    if (!clientMessageId) return null;
    let existing = this.timelineStore.getSubmittedUserMessage(agent.id, clientMessageId);
    if (!existing) {
      this.recordSubmittedPromptItem(
        agent,
        { ...item, messageId: clientMessageId },
        {
          ...(messageId ? { providerMessageId: messageId } : {}),
          ...(turnId ? { turnId } : {}),
        },
      );
      existing = this.timelineStore.getSubmittedUserMessage(agent.id, clientMessageId);
    }
    if (!existing || existing.item.type !== "user_message") return null;
    if (messageId) {
      const enriched = this.timelineStore.enrichSubmittedUserMessage(
        agent.id,
        clientMessageId,
        messageId,
      );
      if (enriched) this.enqueueDurableTimelineUpdate(agent.id, enriched);
    }
    return existing;
  }

  /** The last human prompt that belongs to a failed turn, if one is still in history. */
  private findFailedTurnPrompt(
    agent: ActiveManagedAgent,
    turnId: string | undefined,
  ): { index: number; clientMessageId: string; text: string } | null {
    if (!this.timelineStore.has(agent.id)) return null;
    const rows = this.timelineStore.getRows(agent.id);
    let promptIndex = -1;
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = rows[index]!;
      if (row.item.type !== "user_message") continue;
      if (row.turnId && turnId && row.turnId !== turnId) continue;
      promptIndex = index;
      break;
    }
    const prompt = rows[promptIndex];
    if (!prompt || prompt.item.type !== "user_message") return null;
    const clientMessageId = prompt.item.clientMessageId;
    if (!clientMessageId) return null;
    // Only human prompts come back to the composer or get re-driven. Agent messages
    // and schedule fires carry an envelope and must never land in a chat draft.
    if (parseAgentMessages(prompt.item.text) || isSystemInjectedEnvelope(prompt.item.text)) {
      return null;
    }
    return { index: promptIndex, clientMessageId, text: prompt.item.text };
  }

  /**
   * A turn that dies before producing anything leaves the submitted prompt as
   * dead history. Drop it and tell clients to put the text back in the composer.
   */
  private dropPromptForFailedTurn(agent: ActiveManagedAgent, turnId: string | undefined): void {
    const prompt = this.findFailedTurnPrompt(agent, turnId);
    if (!prompt) return;
    const rows = this.timelineStore.getRows(agent.id);
    const producedOutput = rows
      .slice(prompt.index + 1)
      .some(
        (row) =>
          row.item.type === "assistant_message" ||
          row.item.type === "tool_call" ||
          row.item.type === "reasoning",
      );
    if (producedOutput) return;
    const removed = this.timelineStore.removeRows(
      agent.id,
      (row) =>
        row.item.type === "user_message" && row.item.clientMessageId === prompt.clientMessageId,
    );
    if (removed.length === 0) return;
    this.dispatch({
      type: "prompt_dropped",
      agentId: agent.id,
      clientMessageId: prompt.clientMessageId,
      text: prompt.text,
    });
  }

  /**
   * A retry of a failed turn must not sit below the error card. Drop the trailing
   * system-error rows so the prompt stays (or returns) at the end of the timeline.
   */
  private stripTrailingSystemError(agent: ActiveManagedAgent): void {
    if (!this.timelineStore.has(agent.id)) return;
    const rows = this.timelineStore.getRows(agent.id);
    const trailingSeqs = new Set<number>();
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = rows[index];
      if (!row || row.item.type !== "assistant_message") break;
      if (!row.item.text.startsWith(SYSTEM_ERROR_PREFIX)) break;
      trailingSeqs.add(row.seq);
    }
    if (trailingSeqs.size === 0) return;
    const removed = this.timelineStore.removeRows(agent.id, (row) => trailingSeqs.has(row.seq));
    if (removed.length === 0) return;
    this.dispatch({
      type: "timeline_replacement",
      agentId: agent.id,
      epoch: this.timelineStore.getEpoch(agent.id),
    });
  }

  /**
   * A provider crash is local, so respawn the helper and re-drive the failed prompt
   * here instead of waiting for a client to focus the chat. The run starts after the
   * current turn-failure event has settled, which releases the foreground turn.
   */
  private scheduleCrashRecovery(
    agent: ActiveManagedAgent,
    event: { error?: string | null; code?: string | null; diagnostic?: string | null },
    turnId: string | undefined,
    options: { fromHistory?: boolean } | undefined,
  ): boolean {
    const key = `${agent.id}:${event.error ?? event.code ?? event.diagnostic ?? ""}`;
    const decision = resolveCrashRecovery({
      event,
      fromHistory: options?.fromHistory === true,
      attempts: this.crashRecoveryAttempts.get(key) ?? 0,
    });
    if (decision === "none") return false;
    if (decision === "give-up") {
      this.crashRecoveryAttempts.delete(key);
      return false;
    }
    const prompt = this.findFailedTurnPrompt(agent, turnId);
    if (!prompt) return false;
    this.crashRecoveryAttempts.set(key, (this.crashRecoveryAttempts.get(key) ?? 0) + 1);
    const errorText = event.error ?? event.code ?? event.diagnostic ?? "";
    const timer = setTimeout(() => {
      this.crashRecoveryTimers.delete(key);
      void this.runCrashRecovery(agent.id, prompt, key, errorText);
    }, CRASH_RECOVERY_DELAY_MS);
    const previous = this.crashRecoveryTimers.get(key);
    if (previous) clearTimeout(previous);
    this.crashRecoveryTimers.set(key, timer);
    return true;
  }

  private async runCrashRecovery(
    agentId: string,
    prompt: { clientMessageId: string; text: string },
    key: string,
    errorText: string,
  ): Promise<void> {
    const agent = this.getAgent(agentId);
    if (!agent || agent.lifecycle !== "error" || agent.activeForegroundTurnId) return;
    try {
      if (crashRecoveryReopensSession(errorText)) {
        try {
          await this.reloadAgentSession(agentId);
        } catch (error) {
          this.logger.warn(
            { agentId, err: error },
            "Could not reopen the provider session before retrying",
          );
        }
      }
      await startAgentRun(this, agentId, prompt.text, this.logger, {
        replaceRunning: true,
        runOptions: {
          clientMessageId: prompt.clientMessageId,
          submittedPromptText: prompt.text,
        },
      });
    } catch (error) {
      this.crashRecoveryAttempts.delete(key);
      this.logger.warn({ agentId, err: error }, "Daemon crash recovery failed");
      await this.appendSystemErrorTimelineMessage(
        agent,
        agent.provider,
        error instanceof Error ? error.message : errorText,
      );
    }
  }

  private async appendSystemErrorTimelineMessage(
    agent: ActiveManagedAgent,
    provider: AgentProvider,
    message: string,
    options?: { fromHistory?: boolean },
  ): Promise<void> {
    if (options?.fromHistory) {
      return;
    }

    const normalized = message.trim();
    if (!normalized) {
      return;
    }

    const text = `${SYSTEM_ERROR_PREFIX} ${normalized}`;
    const lastItem = await this.getLastItemFromStores(agent.id);
    if (lastItem?.type === "assistant_message" && lastItem.text === text) {
      return;
    }

    const item: AgentTimelineItem = { type: "assistant_message", text };
    const row = this.recordTimeline(agent.id, item);
    this.dispatchStream(
      agent.id,
      {
        type: "timeline",
        item,
        provider,
      },
      {
        seq: row.seq,
        epoch: this.timelineStore.getEpoch(agent.id),
        timestamp: row.timestamp,
      },
    );
  }

  private formatTurnFailedMessage(
    event: Extract<AgentStreamEvent, { type: "turn_failed" }>,
  ): string {
    const base = event.error.trim();
    const parts = [base.length > 0 ? base : "Provider run failed"];
    const code = event.code?.trim();
    if (code) {
      parts.push(`code: ${code}`);
    }
    const diagnostic = event.diagnostic?.trim();
    if (diagnostic && diagnostic !== base) {
      parts.push(diagnostic);
    }
    return parts.join("\n\n");
  }

  private recordTimeline(
    agentId: string,
    item: AgentTimelineItem,
    options?: {
      timestamp?: string;
      providerMessageId?: string;
      turnId?: string;
    },
  ): AgentTimelineRow {
    item = limitAgentTimelineItemContent(item);
    const row = this.timelineStore.append(agentId, item, options);
    this.enqueueDurableTimelineAppend(agentId, row);
    return row;
  }

  private emitState(agent: ManagedAgent, options?: { persist?: boolean }): void {
    // Keep attention as an edge-triggered unread signal, not a level signal.
    this.checkAndSetAttention(agent);
    if (options?.persist !== false) {
      this.enqueueBackgroundPersist(agent);
    }

    this.syncControls(agent);

    this.logger.trace(
      {
        agentId: agent.id,
        provider: agent.provider,
        sessionId: agent.persistence?.sessionId ?? undefined,
        turnId: agent.activeForegroundTurnId ?? undefined,
        lifecycle: agent.lifecycle,
        activeForegroundTurnId: agent.activeForegroundTurnId,
        pendingPermissions: agent.pendingPermissions.size,
        persist: options?.persist !== false,
      },
      "agent.manager.emit_state",
    );

    this.dispatch({
      type: "agent_state",
      agent: { ...agent },
    });
  }

  private syncControls(agent: ManagedAgent): void {
    if ("session" in agent && agent.session?.controls) {
      agent.controls = agent.session.controls;
    }
  }

  private shouldSuppressGoalFinish(agent: ManagedAgent, event: AgentStreamEvent): boolean {
    return event.type === "turn_completed" && agent.goal?.status === "active" && !agent.internal;
  }

  private checkAndSetAttention(agent: ManagedAgent): void {
    const previousStatus = this.previousStatuses.get(agent.id);
    const currentStatus = agent.lifecycle;
    const suppressFinished = this.suppressFinishedAttention.delete(agent.id);

    // Track the new status
    this.previousStatuses.set(agent.id, currentStatus);

    if (!raisesAttention(agent)) {
      return;
    }

    if (previousStatus !== "error" && currentStatus === "error") {
      this.raiseErrorAttention(agent);
      return;
    }

    const finished = previousStatus === "running" && currentStatus === "idle";
    if (agent.attention.requiresAttention) {
      // The unread finish stays the same; the notifier knows whether the user was told about it.
      if (finished && agent.attention.attentionReason === "finished") {
        this.broadcastAgentAttention(agent, "finished");
      }
      return;
    }

    if (finished) {
      // A goal watcher that is about to continue this chat owns the finish notice.
      if (suppressFinished) {
        return;
      }
      agent.attention = {
        requiresAttention: true,
        attentionReason: "finished",
        attentionTimestamp: new Date(),
      };
      this.broadcastAgentAttention(agent, "finished");
    }
  }

  // The failed state is only shown while error attention is unread, so every new failure raises
  // it, including one that keeps the lifecycle at "error". An error outranks an unread finish,
  // which would otherwise make the failure look green.
  private raiseErrorAttention(agent: ManagedAgent): void {
    if (!raisesAttention(agent)) {
      return;
    }
    if (agent.attention.requiresAttention && agent.attention.attentionReason !== "finished") {
      return;
    }
    agent.attention = {
      requiresAttention: true,
      attentionReason: "error",
      attentionTimestamp: new Date(),
    };
    this.broadcastAgentAttention(agent, "error");
  }

  private enqueueBackgroundPersist(agent: ManagedAgent): void {
    const task = this.persistSnapshot(agent).catch((err) => {
      this.logger.error({ err, agentId: agent.id }, "Failed to persist agent snapshot");
    });
    this.trackBackgroundTask(task);
  }

  private enqueueDurableTimelineAppend(agentId: string, row: AgentTimelineRow): void {
    if (!this.durableTimelineStore) {
      return;
    }
    const task = this.durableTimelineStore.bulkInsert(agentId, [row]).catch((err) => {
      this.logger.error(
        { err, agentId, seq: row.seq, itemType: row.item.type },
        "Failed to append timeline row to durable store",
      );
    });
    this.trackBackgroundTask(task);
  }

  private enqueueDurableTimelineBulkInsert(
    agentId: string,
    rows: readonly AgentTimelineRow[],
  ): void {
    if (!this.durableTimelineStore || rows.length === 0) {
      return;
    }
    const task = this.durableTimelineStore.bulkInsert(agentId, rows).catch((err) => {
      this.logger.error(
        { err, agentId, rowCount: rows.length },
        "Failed to seed durable timeline store",
      );
    });
    this.trackBackgroundTask(task);
  }

  private enqueueDurableTimelineUpdate(agentId: string, row: AgentTimelineRow): void {
    if (!this.durableTimelineStore) return;
    const task = this.durableTimelineStore.updateCommittedRow(agentId, row).catch((err) => {
      this.logger.error(
        { err, agentId, seq: row.seq, itemType: row.item.type },
        "Failed to enrich durable timeline row",
      );
    });
    this.trackBackgroundTask(task);
  }

  private trackBackgroundTask(task: Promise<void>): void {
    this.backgroundTasks.add(task);
    void task.finally(() => {
      this.backgroundTasks.delete(task);
    });
  }

  private trackAgentRegistrationOperation<T>(result: Promise<T>): Promise<T> {
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this.agentRegistrationTasks.add(settled);
    void settled.then(() => {
      this.agentRegistrationTasks.delete(settled);
      return undefined;
    });
    return result;
  }

  /**
   * Flush any background persistence work (best-effort).
   */
  async flush(): Promise<void> {
    await this.flushTasks({ includeAgentRegistrations: false });
  }

  /**
   * Flush persistence and agent registrations that crossed the synchronous
   * shutdown barrier. Those registrations own provider sessions until they
   * either install them or close them.
   */
  async flushForShutdown(): Promise<void> {
    await this.flushTasks({ includeAgentRegistrations: true });
  }

  private async flushTasks(options: { includeAgentRegistrations: boolean }): Promise<void> {
    this.agentStreamCoalescer.flushAll();
    // Drain tasks, including tasks spawned while awaiting.
    while (
      this.backgroundTasks.size > 0 ||
      (options.includeAgentRegistrations && this.agentRegistrationTasks.size > 0)
    ) {
      const pending = options.includeAgentRegistrations
        ? [...this.backgroundTasks, ...this.agentRegistrationTasks]
        : [...this.backgroundTasks];
      await Promise.allSettled(pending);
    }
  }

  private broadcastAgentAttention(
    agent: ManagedAgent,
    reason: "finished" | "error" | "permission" | "question" | "goal-paused" | "goal-complete",
  ): void {
    if (isDelegatedAgent(agent)) {
      return;
    }

    this.onAgentAttention?.({
      agentId: agent.id,
      provider: agent.provider,
      reason,
      attentionTimestamp: agent.attention.requiresAttention
        ? agent.attention.attentionTimestamp
        : null,
    });
  }

  private dispatchStream(
    agentId: string,
    event: AgentStreamEvent,
    metadata?: {
      seq?: number;
      epoch?: string;
      timestamp?: string;
    },
  ): void {
    if (event.type === "timeline") {
      event = {
        ...event,
        item: limitAgentTimelineItemContent(event.item),
      };
    }
    const agent = this.agents.get(agentId);
    // A Hub card names the tool whose call is blocked on the person. Providers
    // do not put it in the elicitation, so keep the latest started call.
    if (event.type === "timeline" && event.item.type === "tool_call")
      hubElicitationRouter.noteToolCall(agentId, event.item.name);
    this.logger.trace(
      {
        agentId,
        provider: event.provider,
        sessionId: agent?.persistence?.sessionId ?? undefined,
        turnId: getAgentStreamEventTurnId(event),
        metadata,
        event,
      },
      "agent.manager.dispatch_stream",
    );
    this.dispatch({ type: "agent_stream", agentId, event, ...metadata });
    if (this.pluginLifecycle && agent && !agent.internal && event.type !== "timeline") {
      publishAgentStream(
        this.pluginLifecycle,
        describeHookAgent({ ...agent, title: agent.config.title }),
        event,
      );
    }
    if (agent && event.type !== "timeline") {
      this.fireObservedStreamHook(agent, event);
    }
  }

  private dispatch(event: AgentManagerEvent): void {
    for (const subscriber of this.subscribers) {
      if (
        subscriber.agentId &&
        (event.type === "agent_stream" || event.type === "agent_removed") &&
        subscriber.agentId !== event.agentId
      ) {
        continue;
      }
      if (
        subscriber.agentId &&
        event.type === "background_work" &&
        subscriber.agentId !== event.agentId
      ) {
        continue;
      }
      if (
        subscriber.agentId &&
        event.type === "agent_state" &&
        subscriber.agentId !== event.agent.id
      ) {
        continue;
      }
      if (
        subscriber.agentId &&
        event.type === "provider_subagent" &&
        subscriber.agentId !==
          (event.event.type === "upsert"
            ? event.event.subagent.parentAgentId
            : event.event.parentAgentId)
      ) {
        continue;
      }
      // Global subscribers (no agentId) skip internal agents unless they opted in.
      if (
        !subscriber.agentId &&
        !subscriber.includeInternal &&
        this.eventBelongsToInternalAgent(event)
      ) {
        continue;
      }
      subscriber.callback(event);
    }
  }

  private eventBelongsToInternalAgent(event: AgentManagerEvent): boolean {
    if (event.type === "agent_state") return event.agent.internal === true;
    if (event.type === "agent_removed") return event.internal;
    if (event.type === "agent_stream") return this.agents.get(event.agentId)?.internal === true;
    if (event.type === "background_work") return this.agents.get(event.agentId)?.internal === true;
    if (event.type !== "provider_subagent") return false;
    const parentAgentId =
      event.event.type === "upsert"
        ? event.event.subagent.parentAgentId
        : event.event.parentAgentId;
    return this.agents.get(parentAgentId)?.internal === true;
  }

  private async normalizeConfig(
    config: AgentSessionConfig,
    options: NormalizeConfigOptions = {},
  ): Promise<AgentSessionConfig> {
    const normalized: AgentSessionConfig = { ...this.withConvertedOptions(config) };

    // Always resolve cwd to absolute path for consistent history file lookup
    if (normalized.cwd) {
      normalized.cwd = resolve(normalized.cwd);
      // Only a session that will run in the directory needs it to still be there. Reading
      // an archived agent's history runs nothing, and must survive the worktree it ran in
      // being removed when its workspace was archived.
      if (options.purpose !== "history") {
        await assertUsableWorkingDirectory(normalized.cwd);
      }
    }

    if (typeof normalized.model === "string") {
      const trimmed = normalized.model.trim();
      normalized.model = trimmed.length > 0 && trimmed !== "default" ? trimmed : undefined;
    }

    const shouldResolveDefaultModel = options.resolveDefaultModel ?? true;
    if (shouldResolveDefaultModel && !normalized.model) {
      const defaultModelId = await this.resolveDefaultModelId(normalized);
      if (defaultModelId) {
        normalized.model = defaultModelId;
      }
    }

    return this.applyProviderConfiguration(normalized);
  }

  private applyProviderConfiguration(config: AgentSessionConfig): AgentSessionConfig {
    const definition = this.providerDefinitions.get(config.provider);
    assertDeniedToolsSupported(
      config.provider,
      definition?.supportsDeniedTools === true,
      config.deniedTools,
    );
    this.validateToolPolicyServers(config);
    if (config.toolPolicy && !definition?.applyToolPolicy) {
      throw new Error(
        `Provider '${config.provider}' cannot preapprove exact MCP tools for unattended execution`,
      );
    }
    return definition?.applyToolPolicy
      ? definition.applyToolPolicy(config, config.toolPolicy)
      : config;
  }

  private validateToolPolicyServers(config: AgentSessionConfig): void {
    if (!config.toolPolicy) return;
    const serverNames = new Set(Object.keys(config.mcpServers ?? {}));
    for (const grant of config.toolPolicy.preapproved) {
      if (!serverNames.has(grant.server)) {
        throw new Error(
          `toolPolicy preapproval '${grant.server}.${grant.tool}' requires MCP server '${grant.server}' in the same agent request`,
        );
      }
    }
  }

  private async resolveDefaultModelId(config: AgentSessionConfig): Promise<string | undefined> {
    const client = this.clients.get(config.provider);
    if (!client) {
      return undefined;
    }
    try {
      const catalog = await client.fetchCatalog({
        scope: "workspace",
        cwd: config.cwd,
        force: false,
      });
      return (catalog.models.find((model) => model.isDefault) ?? catalog.models[0])?.id;
    } catch {
      // Provider may not support model listing â€” leave model undefined.
      return undefined;
    }
  }

  private async buildLaunchSystemPrompt(
    storedConfig: AgentSessionConfig,
    agentId: string,
  ): Promise<string | undefined> {
    const { launchConfig } = await this.prepareSessionConfig(storedConfig, agentId);
    const projectInstructions = await this.readProjectInstructions(storedConfig.cwd);
    const withProjectInstructions = this.appendSystemPromptText(launchConfig, projectInstructions);
    const withHubInstructions = this.appendSystemPromptText(
      withProjectInstructions,
      HUB_AUTOMATION_CHAT_INSTRUCTION,
    );
    return withHubInstructions.daemonAppendSystemPrompt;
  }

  /** The adapter a provider id runs on: a custom provider is named by the one it extends. */
  private adapterOf(provider: AgentProvider): AgentProvider {
    return resolveAdapter({
      provider,
      extendsOf: (id) => this.providerDefinitions.get(id)?.derivedFromProviderId,
    });
  }

  /**
   * Options older data carries are converted for the adapter the provider runs on, before
   * defaults merge and before anything is stored; nothing past the manager sees the old keys.
   */
  private convertLegacyOptions<T extends ProviderOptions | undefined>(
    provider: AgentProvider,
    options: T,
  ): T {
    return convertLegacyOptions({ provider: this.adapterOf(provider), options }) as T;
  }

  private withConvertedOptions(config: AgentSessionConfig): AgentSessionConfig {
    const providerOptions = this.convertLegacyOptions(config.provider, config.providerOptions);
    return this.convertLegacySessionConfig(
      providerOptions === config.providerOptions ? config : { ...config, providerOptions },
    );
  }

  convertLegacySessionConfig<T extends Parameters<typeof convertLegacyClaudeUltracode>[0]>(
    config: T,
  ): T {
    return convertLegacyClaudeUltracode(config, this.adapterOf(config.provider));
  }

  private async prepareSessionConfig(
    config: AgentSessionConfig,
    agentId: string,
    options: NormalizeConfigOptions & {
      taskTargetLabel?: string;
      paseoTools?: "none";
    } = {},
  ): Promise<PreparedSessionConfig> {
    if (options.paseoTools === "none") {
      const storedConfig = await this.normalizeConfig(
        stripInternalPaseoMcpServer({ ...config, mcpServers: undefined, toolPolicy: undefined }),
        { env: options.env, purpose: options.purpose },
      );
      return { storedConfig, launchConfig: storedConfig, paseoToolPolicy: { enabled: false } };
    }
    let storedConfig = await this.normalizeConfig(stripInternalPaseoMcpServer(config), {
      env: options.env,
      purpose: options.purpose,
      resolveDefaultModel: options.resolveDefaultModel,
    });
    const paseoToolPolicy = this.paseoToolsEnabled
      ? this.resolvePaseoToolPolicy(storedConfig.provider)
      : { enabled: false };
    const bridgeServers = this.mcpBridgeManager?.getAgentMcpServers(agentId);
    const sharedMcpServers = { ...this.sharedMcpServers, ...bridgeServers };
    // Cursor only receives tools passed on session/new. The full catalog stays
    // behind the inject switch; Hub automation tools, plan_create_update, and
    // ask_user are registered either way.
    const baseLaunchConfig = this.applyDaemonAppendSystemPrompt(
      withRuntimePaseoMcpServer({
        config: storedConfig,
        agentId,
        mcpBaseUrl: this.mcpBaseUrl,
        mcpAuthToken: this.mcpAuthToken,
        sharedMcpServers,
      }),
    );
    // Daemon-level workflow mode prompt (Ask/Debug/Multitask/Agent). Composed
    // at launch from the persisted workflowModeId; never persisted itself.
    const workflowFragment = composeWorkflowPrompt(storedConfig.workflowModeId, {
      agentId,
      cwd: storedConfig.cwd,
      debugEndpoint: this.debugIngestBaseUrl ? `${this.debugIngestBaseUrl}/${agentId}` : undefined,
      debugLogPath: this.debugLogPathFor(agentId),
      debugSessionId: agentId,
      taskTargetLabel:
        options.taskTargetLabel ?? this.agents.get(agentId)?.labels[MULTITASK_TASK_TARGET_LABEL],
    });
    const launchConfig = workflowFragment
      ? this.appendSystemPromptText(baseLaunchConfig, workflowFragment)
      : baseLaunchConfig;
    return { storedConfig, launchConfig, paseoToolPolicy };
  }

  private applyDaemonAppendSystemPrompt(config: AgentSessionConfig): AgentSessionConfig {
    const daemonAppendSystemPrompt = this.appendSystemPrompt.trim();
    const next = { ...config };
    delete next.daemonAppendSystemPrompt;

    return daemonAppendSystemPrompt
      ? {
          ...next,
          daemonAppendSystemPrompt,
        }
      : next;
  }

  private appendSystemPromptText(
    config: AgentSessionConfig,
    prompt: string | null | undefined,
  ): AgentSessionConfig {
    const trimmed = prompt?.trim();
    if (!trimmed) return config;
    const existing = config.daemonAppendSystemPrompt?.trim();
    return {
      ...config,
      daemonAppendSystemPrompt: existing ? `${existing}\n\n${trimmed}` : trimmed,
    };
  }

  private async readProjectInstructions(cwd: string): Promise<string> {
    if (!this.resolveProjectInstructions) return "";
    try {
      return (await this.resolveProjectInstructions(cwd)).trim();
    } catch (error) {
      this.logger.warn(
        { cwd, err: error },
        "Failed to resolve project chat instructions; creating chat without them",
      );
      return "";
    }
  }

  // eslint-disable-next-line complexity -- merge: combined two implementations
  private async buildLaunchContext(
    agentId: string,
    client: AgentClient,
    cwd: string,
    paseoToolPolicy: ProviderPaseoToolsPolicy | undefined,
    env: Record<string, string> | undefined,
    opening:
      | {
          reason: PluginSessionOpenRequest["reason"];
          purpose: PluginSessionOpenRequest["purpose"];
          workspaceId?: string | null;
          title?: string | null;
          background?: boolean;
          labels?: Record<string, string>;
          metadata?: AgentMetadata;
        }
      | undefined,
    model: string | null | undefined,
    paseoTools?: "none",
  ): Promise<AgentLaunchContext> {
    // A plugin changing during this open must still make the resulting session stale.
    const generation = this.sessionOpenGeneration;
    this.detachPluginTools(agentId);
    let appendSystemPrompt: string[] | undefined;
    let mcpServers: AgentSessionConfig["mcpServers"];
    let mcpServerOwners: Record<string, string> | undefined;
    if (this.pluginLifecycle) {
      const request = {
        agentId,
        provider: client.provider,
        cwd,
        workspaceId: opening?.workspaceId ?? null,
        reason: opening?.reason ?? "resume",
        purpose: opening?.purpose ?? "interactive",
        env: { ...env },
        title: opening?.title ?? null,
        background: opening?.background === true,
        ...agentEntityData(opening),
        tools: [],
        mcpServers: {},
      };
      const transformed = await this.pluginLifecycle.before("agent.open.before", request);
      env = transformed.env;
      if (request.purpose === "interactive") {
        this.attachedPluginTools.set(agentId, transformed.tools as AttachedAgentTool[]);
        appendSystemPrompt = transformed.appendSystemPrompt;
        mcpServers = transformed.mcpServers;
        mcpServerOwners = transformed.mcpServerOwners;
      }
    }
    const context: AgentLaunchContext = {
      agentId,
      ...pluginPromptContext(appendSystemPrompt),
      mcpServers,
      mcpServerOwners,
      env: {
        ...env,
        ...agentIdentityEnv({ agentId, cwd, opening }),
      },
      ...(opening?.purpose === "history" || !this.sessionHooks
        ? {}
        : { sessionHooks: this.sessionHooks }),
    };
    const maxTools = this.toolSurfaceLimitFor(client.provider, model);
    if (maxTools) context.maxTools = maxTools;
    const useNativeTools =
      paseoTools !== "none" &&
      this.paseoToolsEnabled &&
      isPaseoToolPolicyEnabled(paseoToolPolicy) &&
      client.capabilities.supportsNativePaseoTools;
    if (
      this.paseoToolCatalogFactory &&
      (useNativeTools || this.getPluginTools(agentId).length > 0)
    ) {
      try {
        const catalog = await this.paseoToolCatalogFactory({
          callerAgentId: agentId,
          paseoToolPolicy,
        });
        if (useNativeTools) context.paseoTools = catalog;
      } catch (error) {
        this.detachPluginTools(agentId);
        throw error;
      }
    }
    this.sessionOpenGenerations.set(agentId, generation);
    return context;
  }

  private resolveProviderLaunchConfig(
    launchConfig: AgentSessionConfig,
    launchContext: AgentLaunchContext,
  ): AgentSessionConfig {
    const savedServerNames = new Set(
      Object.keys(stripInternalPaseoMcpServer(launchConfig).mcpServers ?? {}),
    );
    for (const name of Object.keys(launchContext.mcpServers ?? {})) {
      const owner = launchContext.mcpServerOwners?.[name];
      if (name === PASEO_MCP_SERVER_NAME || savedServerNames.has(name)) {
        const existingOwner = savedServerNames.has(name)
          ? "agent saved configuration"
          : "Paseo internal MCP server";
        throw new Error(`MCP server '${name}' from plugin ${owner} collides with ${existingOwner}`);
      }
    }
    launchConfig = { ...launchConfig, pluginAppendSystemPrompt: launchContext.appendSystemPrompt };
    const merged =
      Object.keys(launchContext.mcpServers ?? {}).length > 0
        ? {
            ...launchConfig,
            mcpServers: { ...launchConfig.mcpServers, ...launchContext.mcpServers },
          }
        : launchConfig;
    return launchContext.paseoTools ? stripInternalPaseoMcpServer(merged) : merged;
  }

  private async requireAvailableClient(options: { provider: AgentProvider }): Promise<AgentClient> {
    const client = this.clients.get(options.provider);
    if (!client) {
      const configuredProviders = this.getConfiguredProviderIds();
      throw new Error(
        `Unknown provider '${options.provider}'. Configured providers: ${formatProviderList(
          configuredProviders,
        )}.`,
      );
    }

    let unavailableReason: string | null = null;
    // A freshly started CLI can fail its first availability probe while it
    // settles, especially right after a daemon restart. Probe for a short window
    // before reporting the provider as unavailable.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (attempt > 0) {
        await new Promise<void>((done) => setTimeout(done, 1000));
      }
      try {
        if (await client.isAvailable()) {
          return client;
        }
      } catch (error) {
        unavailableReason = error instanceof Error ? error.message : String(error);
      }
    }

    const availableProviders = (await this.listProviderAvailability())
      .filter((entry) => entry.available)
      .map((entry) => entry.provider);
    const providerList = formatProviderList(availableProviders);
    const reason = unavailableReason ? ` Reason: ${unavailableReason}.` : "";
    throw new Error(
      `Provider '${options.provider}' is not available.${reason} Available providers: ${providerList}. Use one of those providers, or install/configure '${options.provider}'.`,
    );
  }

  assertProviderEnabled(provider: AgentProvider): void {
    this.requireEnabledProvider(provider);
  }

  private requireEnabledProvider(provider: AgentProvider): void {
    if (this.providerEnabled.get(provider) === false) {
      throw new Error(`Provider '${provider}' is disabled`);
    }
  }

  private getConfiguredProviderIds(): AgentProvider[] {
    return Array.from(new Set([...this.providerEnabled.keys(), ...this.clients.keys()]));
  }

  private requireClient(provider: AgentProvider): AgentClient {
    const client = this.clients.get(provider);
    if (!client) {
      throw new Error(`No client registered for provider '${provider}'`);
    }
    return client;
  }

  private async syncNativeArchiveState(
    provider: AgentProvider,
    persistence: AgentPersistenceHandle | null | undefined,
    state: "archive" | "restore",
  ): Promise<void> {
    if (!persistence) return;
    const client = this.clients.get(provider);
    const sync =
      state === "archive" ? client?.archiveNativeSession : client?.unarchiveNativeSession;
    if (!sync) return;
    if (state === "restore") {
      await sync.call(client, persistence);
      return;
    }
    try {
      await sync.call(client, persistence);
    } catch (error) {
      this.logger.warn(
        { error, provider, sessionId: persistence.sessionId },
        "Failed to archive native session (best-effort)",
      );
    }
  }

  private requireAgent(id: string): LiveManagedAgent {
    const normalizedId = validateAgentId(id, "requireAgent");
    const agent = this.agents.get(normalizedId);
    if (!agent) {
      throw new Error(`Unknown agent '${normalizedId}'`);
    }
    return agent;
  }

  private requireSessionAgent(id: string): ActiveManagedAgent {
    const agent = this.requireAgent(id);
    if (agent.session === null) {
      throw new Error(`Agent '${agent.id}' has no managed session`);
    }
    return agent;
  }

  private requirePublicAgent(id: string): LiveManagedAgent {
    const agent = this.requireAgent(id);
    if (agent.internal) {
      throw new Error(`Unknown agent '${agent.id}'`);
    }
    return agent;
  }
}

function matchesImportableSessionQuery(
  session: ImportableProviderSession,
  rawQuery: string | undefined,
): boolean {
  const query = rawQuery?.trim().toLowerCase();
  if (!query) return true;
  const cwdBasename = basename(session.cwd.replaceAll("\\", "/"));
  return [session.title, session.firstPromptPreview, session.lastPromptPreview, cwdBasename].some(
    (value) => value?.toLowerCase().includes(query),
  );
}

export function commandMayHaveChangedExternalState(command: string): boolean {
  const normalized = command.toLowerCase();
  // Commands that operate on remote state and do NOT trigger local file
  // watchers. Local git mutations (commit, checkout, merge, rebase, reset,
  // pull) are already caught by watchers on .git/HEAD and refs/heads/.
  return (
    // GitHub PR operations (merge, close, create, edit, comment, review)
    /\bgh\s+pr\s+(merge|close|create|edit|comment|review)\b/.test(normalized) ||
    // Pushes to remote â€” local refs unchanged, but remote state (PR checks,
    // mergeable status) may shift immediately after.
    /\bgit\s+push\b/.test(normalized) ||
    // Fetches update refs/remotes/ which our watchers do not watch, so
    // ahead/behind counts can drift stale until the next refresh.
    /\bgit\s+fetch\b/.test(normalized)
  );
}

function pluginPromptContext(
  appendSystemPrompt: string[] | undefined,
): Pick<AgentLaunchContext, "appendSystemPrompt"> {
  return appendSystemPrompt?.length ? { appendSystemPrompt } : {};
}
