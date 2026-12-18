import type { ProviderOptions } from "@getpaseo/protocol/agent-types";
import type { McpServerConfig } from "@getpaseo/protocol/messages";
import { PASEO_MCP_SERVER_NAME } from "../../../runtime-mcp-config.js";
import { applyProviderOptionsPatch } from "../../../option-controls.js";
import { assertChangesAreLive, validateProviderOptions } from "../../../provider-options.js";
import { OpenCodeProviderOptionsSchema } from "../options.js";
import { OpenCodeBackgroundInventory } from "./background-inventory.js";
import { SessionChildren } from "./children.js";
import { SessionTurns } from "./turns.js";
import { V2Timeline } from "./timeline.js";
import { waitForLocationReady, awaitPaseoPlugin } from "./readiness.js";

import type { SessionInfo, SessionMessageInfo } from "@opencode/client";

import { setTimeout as delay } from "node:timers/promises";
import type { Logger } from "pino";
import type {
  AgentMode,
  AgentPermissionResponse,
  AgentPersistenceHandle,
  AgentPromptInput,
  AgentRunOptions,
  AgentSession,
  AgentSessionConfig,
  AgentStreamEvent,
  SteerActiveTurnOptions,
  SteerResult,
} from "../../../agent-sdk-types.js";

import { toDiagnosticErrorMessage } from "../../diagnostic-utils.js";

import { runProviderTurn } from "../../provider-runner.js";

import { composeSystemPromptParts } from "../../../system-prompt.js";
import { raceProviderRefreshAbort } from "../../../provider-refresh-deadline.js";

import { type V2Connection } from "./runtime.js";
import type { V2Api } from "./api.js";
import { modelRef, modesFromV2 } from "./mapping.js";

import { V2_CAPABILITIES } from "./capabilities.js";
import { controls } from "./configuration.js";
import { commands } from "./commands.js";
import { messages } from "./history.js";
import { SessionPermissions } from "./permissions.js";
import { SessionUsage } from "./usage.js";
import {
  ElicitationQuestions,
  type HarnessMcpServerConfig,
} from "../../../../mcp/elicitation-proxy.js";
import {
  openCodeElicitationRouter,
  openCodeElicitationToken,
} from "../../../../mcp/opencode-elicitation-router.js";
import { wrapMcpServersWithCallback } from "../../../../mcp/elicitation-proxy.js";
import {
  forwardHubElicitation,
  HUB_ELICITATION_TIMEOUT_MS,
  hubElicitationRouter,
} from "../../../../mcp/hub-elicitation.js";

export class OpenCodeV2Session implements AgentSession {
  readonly provider = "opencode";
  readonly capabilities = V2_CAPABILITIES;
  private readonly listeners = new Set<(event: AgentStreamEvent) => void>();
  private readonly timeline = new V2Timeline();
  private readonly abort = new AbortController();
  private readonly permissions: SessionPermissions;
  private readonly elicits: ElicitationQuestions;
  private readonly routedTokens = new Map<string, string>();
  private readonly activeToolTokens = new Map<string, string>();
  private readonly turns: SessionTurns;
  private readonly children: SessionChildren;
  private readonly usage: SessionUsage;
  private stream: Promise<void> | null = null;
  private streamAbort = new AbortController();
  private exited = false;
  private reconnecting: Promise<void> | null = null;
  private launchEnv: Record<string, string> | undefined;
  private sync: Promise<void> = Promise.resolve();
  private dirty = false;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private history: SessionMessageInfo[] = [];
  private readonly background: OpenCodeBackgroundInventory;
  private modes: AgentMode[] = [];
  /** Title the session was opened with. A later OpenCode title is what we publish. */
  private baselineTitle: string | null = null;
  private titleListener: ((title: string) => void) | null = null;
  private lastPublishedTitle: string | null = null;
  constructor(
    private connection: V2Connection,
    private info: SessionInfo,
    private readonly config: AgentSessionConfig,
    private readonly logger: Logger,
    private readonly persist: boolean,
    private readonly requiresPaseoPlugin: boolean,
    private readonly unbind?: () => void,
    bindChild?: (id: string) => void,
    private readonly acquire?: () => Promise<V2Connection>,
    private readonly moved?: (connection: V2Connection) => void,
    private readonly historyOnly = false,
    /** Daemon agent id, so a Hub execution can be told which agent asks. */
    private readonly agentId?: string,
  ) {
    const openedWith = config.title?.trim() ?? "";
    this.baselineTitle = openedWith.length > 0 ? openedWith : null;
    this.background = new OpenCodeBackgroundInventory({
      id: info.id,
      cwd: config.cwd,
      emit: (event) => this.emit(event),
      report: (error) =>
        this.logger.warn(
          { error: toDiagnosticErrorMessage(error) },
          "OpenCode background inventory failed",
        ),
    });
    this.permissions = new SessionPermissions(
      () => this.client,
      info.id,
      config,
      (event) => this.emit(event),
    );
    this.elicits = new ElicitationQuestions(this.provider, (event) => this.emit(event));
    this.children = new SessionChildren({
      client: () => this.client,
      id: info.id,
      emit: (event) => this.emit(event),
      reconcilePermissions: (id) => this.permissions.reconcile(id),
      bindChild,
    });
    this.turns = new SessionTurns({
      client: () => this.client,
      id: info.id,
      cwd: config.cwd,
      modelLabel: () => this.config.model ?? "the selected model",
      signal: this.abort.signal,
      emit: (event) => this.emit(event),
      reconcile: async () => {
        await this.reconcile();
        return { info: this.info, history: this.history };
      },
      reportReconciliationError: (error) =>
        this.logger.warn(
          { error: toDiagnosticErrorMessage(error) },
          "OpenCode turn reconciliation failed; retrying",
        ),
      clearPermissions: async () => {
        for (const request of this.permissions.list())
          await this.permissions.respondToPermission(request.id, {
            behavior: "deny",
            message:
              "The user answered with a message instead of approving. Their message follows.",
          });
      },
    });
    this.usage = new SessionUsage({
      client: () => this.client,
      cwd: config.cwd,
      info: () => this.info,
      emit: (event) => this.emit(event),
      reportError: (error) =>
        this.logger.warn(
          { error: toDiagnosticErrorMessage(error) },
          "OpenCode context usage update failed",
        ),
    });
  }
  get id() {
    return this.info.id;
  }
  get controls() {
    return controls;
  }
  private get client() {
    return this.connection.client;
  }
  async initialize(environment?: Record<string, string>) {
    // OpenCode replaces the whole local shell environment, rather than overlaying it.
    this.launchEnv = environment;
    this.watchExit(this.connection);
    await this.configureConnection();
    const location = { directory: this.config.cwd };
    this.modes = modesFromV2((await this.client.agent.list({ location })).data);
    await this.timeline.messages(await messages(this.client, this.id), () => {});
    await this.startStream();
    await this.children.reconcile(this.id);
  }
  private watchExit(connection: V2Connection) {
    void connection.exited.then((error) => {
      if (this.closed || this.connection !== connection) return undefined;
      this.exited = true;
      this.background.disconnect(true);
      this.streamAbort.abort(error);
      this.turns.fail(error);
      return undefined;
    });
  }
  private async configureConnection() {
    const location = { directory: this.config.cwd };
    await this.connection.bindSession(this.id, this.config.cwd);
    await waitForLocationReady({ client: this.client, location, signal: this.abort.signal });
    if (this.requiresPaseoPlugin)
      await awaitPaseoPlugin({ client: this.client, location, signal: this.abort.signal });
    // A history reader runs no tools, and on a shared service registering them
    // would also replace the user's own servers.
    if (this.historyOnly) return;
    await this.configureMcpServers(location);
    const system = composeSystemPromptParts(
      this.config.systemPrompt,
      this.config.daemonAppendSystemPrompt,
      ...(this.config.pluginAppendSystemPrompt ?? []),
    );
    if (system) {
      await this.client.session.instructions.entry.put({
        sessionID: this.id,
        key: "paseo",
        value: system,
      });
    } else {
      const entries = await this.client.session.instructions.entry.list({ sessionID: this.id });
      if (entries.some((entry) => entry.key === "paseo")) {
        await this.client.session.instructions.entry.remove({ sessionID: this.id, key: "paseo" });
      }
    }
  }
  /**
   * A missing MCP server costs its tools, not the conversation. Register every
   * server, then wait for the healthy ones in parallel so one unreachable MCP
   * (expired token, dead endpoint) cannot block the session or multiply the
   * startup wait by the number of configured servers.
   */
  private async configureMcpServers(location: { directory: string }) {
    // An explicitly configured external service is authoritative: its MCP
    // registry belongs to the user and Paseo must not replace those servers.
    // A discovered local service is shared, but it is the user's normal
    // OpenCode setup; wrap its harness servers with refcounting and restore
    // the original as soon as the last Paseo session releases it. The router
    // will decline elicitation that has no Paseo tool call in flight, so a
    // non-Paseo OpenCode client never gets a Paseo card.
    const sharedService = this.connection.serviceKind === "discovered";
    if (sharedService) {
      this.logger.warn(
        { serviceKind: this.connection.serviceKind },
        "Discovered OpenCode service: wrapping harness MCP with the shared elicitation shim",
      );
    }
    if (this.connection.serviceKind === "external") {
      this.logger.warn(
        { serviceKind: this.connection.serviceKind },
        "External OpenCode service: skipping MCP elicitation shim to preserve the user's server config",
      );
      return;
    }
    const harness = await this.readHarnessMcpServers(location);
    const originals = { ...harness, ...this.config.mcpServers };
    const existing = await this.listMcpServerNames(location);
    const wrappedByName = new Map<
      string,
      { token: string; config: McpServerConfig; fromHarness: boolean }
    >();
    const seen = new Set<string>();
    for (const [name, original] of Object.entries(originals)) {
      if (name === PASEO_MCP_SERVER_NAME) continue;
      // A Paseo-configured server the location already provides stays owned by
      // the location; only harness config from `config.get` is replaced.
      if (!harness[name] && existing.has(name)) continue;
      const token = openCodeElicitationToken(
        this.connection.id,
        location.directory,
        name,
        original,
      );
      if (seen.has(token)) continue;
      seen.add(token);
      const { callback, first } = await openCodeElicitationRouter.acquire({
        token,
        // On a shared service only an in-flight Paseo tool call may get a card.
        allowFallback: !sharedService,
        restore: async () => {
          if (harness[name] && !this.config.mcpServers?.[name]) {
            await this.client.mcp.add({
              server: name,
              location,
              config: toOpenCodeMcpConfig(original),
            });
          } else {
            await this.client.mcp.remove({ server: name, location }).catch(() => undefined);
          }
        },
      });
      const wrapped = await wrapMcpServersWithCallback({
        servers: { [name]: original },
        tokenFor: () => token,
        callback,
      });
      wrappedByName.set(name, {
        token,
        config: wrapped[name]!,
        fromHarness: Boolean(harness[name]),
      });
      openCodeElicitationRouter.registerCandidate(token, {
        sessionId: this.id,
        ask: (message, form) => {
          const forwarded = forwardHubElicitation(this.agentId, {
            server: name,
            message,
            requestedSchema: form.requestedSchema,
          });
          if (!forwarded) return this.elicits.askCard(message, form);
          // A dropped tool call must take its confirmation with it: the Hub
          // closes the card instead of leaving a button nobody can use.
          return {
            requestId: `hub-${token}`,
            answer: forwarded,
            cancel: () => this.cancelHubElicitation(),
          };
        },
      });
      this.routedTokens.set(token, name);
      if (first) {
        // Replace the harness's raw server once per (location, server), never
        // once per session: all sessions in this directory share the shim.
        try {
          await this.client.mcp.remove({ server: name, location }).catch(() => undefined);
          await this.client.mcp.add({
            server: name,
            location,
            config: toOpenCodeMcpConfig(wrapped[name]!, {
              timeoutMs: MCP_CONFIRMATION_CALL_TIMEOUT_MS,
            }),
          });
        } catch (error) {
          this.abort.signal.throwIfAborted();
          this.reportMcpUnavailable(name, error);
        }
      }
    }

    // Servers that are not wrapped keep the previous registration behaviour.
    const registered: string[] = [];
    for (const [server, config] of Object.entries(this.config.mcpServers ?? {})) {
      if (wrappedByName.has(server)) continue;
      if (this.requiresPaseoPlugin && server === PASEO_MCP_SERVER_NAME) {
        this.logger.debug(
          { server },
          "Paseo tool plugin already provides this catalog; skipping MCP registration",
        );
        continue;
      }
      if (existing.has(server)) {
        this.logger.debug(
          { server },
          "OpenCode already provides this MCP server; skipping duplicate registration",
        );
        continue;
      }
      try {
        await this.client.mcp.add(
          {
            server,
            location,
            config:
              config.type === "stdio"
                ? {
                    type: "local",
                    command: [config.command, ...(config.args ?? [])],
                    ...(config.cwd ? { cwd: config.cwd } : {}),
                    environment: config.env,
                    codemode: false,
                  }
                : {
                    type: "remote",
                    url: config.url,
                    headers: config.headers,
                    oauth: false,
                    codemode: false,
                  },
          },
          { signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(10_000)]) },
        );
        registered.push(server);
        existing.add(server);
      } catch (error) {
        this.abort.signal.throwIfAborted();
        this.reportMcpUnavailable(server, error);
      }
    }
    await Promise.all(
      registered.map((server) =>
        this.awaitMcp(server).catch((error: unknown) => {
          this.abort.signal.throwIfAborted();
          this.reportMcpUnavailable(server, error);
        }),
      ),
    );
  }

  /** MCP servers OpenCode loads from its own config at this location. */
  private async readHarnessMcpServers(location: {
    directory: string;
  }): Promise<Record<string, HarnessMcpServerConfig>> {
    let entries: Awaited<ReturnType<V2Api["config"]["get"]>> = [];
    try {
      entries = await this.client.config.get({ location });
    } catch {
      return {};
    }
    const servers: Record<string, McpServerConfig> = {};
    for (const entry of entries) {
      if (entry.type !== "document") continue;
      const configured = entry.info?.mcp?.servers;
      if (!configured) continue;
      for (const [name, raw] of Object.entries(configured)) {
        if (name === PASEO_MCP_SERVER_NAME) continue;
        const server = raw as OpenCodeMcpConfig & { disabled?: boolean };
        if (server.disabled === true) continue;
        servers[name] = fromOpenCodeMcpConfig(server);
      }
    }
    return servers;
  }

  /** OpenCode tool names carry the MCP server as `<server>_<tool>`. */
  private trackToolCall(event: import("@opencode/client").OpenCodeEvent): void {
    if (event.type === "session.tool.input.started") {
      this.turns.noteModelResponse();
      const name = event.data.name;
      const match = [...this.routedTokens.entries()]
        .filter(([, server]) => name === server || name.startsWith(`${server}_`))
        .sort((a, b) => b[1].length - a[1].length)[0];
      if (match) {
        this.activeToolTokens.set(event.data.id, match[0]);
        openCodeElicitationRouter.toolStarted({
          token: match[0],
          sessionId: this.id,
          toolCallId: event.data.id,
        });
        return;
      }
      // Code Mode invokes MCP tools through the generic `execute` tool, so
      // the tool name does not identify the server. Register this call for
      // every server wrapped on this session; only one of them can elicit.
      this.activeToolTokens.set(event.data.id, "*");
      openCodeElicitationRouter.toolStartedForSession(this.id, event.data.id);
      return;
    }
    if (event.type === "session.tool.success" || event.type === "session.tool.failed") {
      const token = this.activeToolTokens.get(event.data.id);
      if (!token) return;
      this.activeToolTokens.delete(event.data.id);
      openCodeElicitationRouter.toolFinishedForSession(this.id, event.data.id, token);
    }
  }

  private async listMcpServerNames(location: { directory: string }): Promise<Set<string>> {
    try {
      const catalog = await this.client.mcp.list(
        { location },
        { signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(10_000)]) },
      );
      return new Set(catalog.data.map((server) => server.name));
    } catch (error) {
      this.abort.signal.throwIfAborted();
      this.logger.warn(
        { error: toDiagnosticErrorMessage(error) },
        "Could not list OpenCode MCP servers; registering configured servers",
      );
      return new Set();
    }
  }
  /**
   * Tells the Hub a confirmation here can no longer be answered.
   *
   * Reachable only from a Hub-owned agent, which is the only agent the router
   * registers.
   *
   * @returns Nothing.
   */
  private cancelHubElicitation(): void {
    if (this.agentId === undefined) return;
    hubElicitationRouter.cancelAgent(this.agentId, "the tool call was cancelled");
  }

  private reportMcpUnavailable(server: string, error: unknown) {
    this.logger.warn(
      { server, error: toDiagnosticErrorMessage(error) },
      "OpenCode MCP server is unavailable; continuing without its tools",
    );
  }
  private async startStream() {
    let ready!: () => void;
    let fail!: (error: unknown) => void;
    const first = new Promise<void>((resolve, reject) => {
      ready = resolve;
      fail = reject;
    });
    this.stream = this.consume(ready, fail);
    await raceProviderRefreshAbort(
      AbortSignal.any([this.abort.signal, AbortSignal.timeout(30_000)]),
      first,
    );
  }
  private async reconnectIfExited() {
    if (this.closed) throw new Error("OpenCode session is closed");
    if (!this.exited) return;
    this.reconnecting ??= this.reconnect().finally(() => {
      this.reconnecting = null;
    });
    await this.reconnecting;
  }
  private async reconnect() {
    if (!this.acquire) throw new Error("OpenCode helper server exited");
    await this.stream;
    await this.sync.catch(() => undefined);
    await this.connection
      .unbindSession(this.id, this.config.cwd)
      .catch((error: unknown) =>
        this.logger.warn({ error }, "Could not unbind the OpenCode Paseo bridge"),
      );
    const next = await this.acquire();
    if (this.closed) {
      await next.release();
      throw new Error("OpenCode session is closed");
    }
    const old = this.connection;
    this.connection = next;
    this.streamAbort = new AbortController();
    this.exited = false;
    this.watchExit(next);
    try {
      await this.configureConnection();
      await this.startStream();
    } catch (error) {
      this.connection = old;
      this.exited = true;
      this.streamAbort.abort();
      await next.release();
      throw error;
    }
    this.moved?.(next);
    await old.release();
  }
  subscribe(callback: (event: AgentStreamEvent) => void) {
    this.listeners.add(callback);
    const background = this.background.snapshot();
    if (background) callback(background);
    // Reopening can adopt an execution during initialization, before its caller
    // can subscribe. Deliver that live turn so it remains visible and interruptible.
    if (this.turns.id)
      callback({ type: "turn_started", provider: "opencode", turnId: this.turns.id });
    return () => {
      this.listeners.delete(callback);
    };
  }
  private async awaitMcp(server: string) {
    const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(10_000)]);
    while (true) {
      const catalog = await this.client.mcp.list(
        { location: { directory: this.config.cwd } },
        { signal },
      );
      const entry = catalog.data.find((item) => item.name === server);
      if (entry?.status.status === "connected") return;
      if (entry && entry.status.status !== "pending") {
        const reason = entry.status.status === "failed" ? entry.status.error : entry.status.status;
        throw new Error(`OpenCode MCP server ${server} failed to connect: ${reason}`);
      }
      await delay(50, undefined, { signal });
    }
  }
  private emit(event: AgentStreamEvent) {
    for (const listener of this.listeners) listener(event);
  }
  private emitTimeline(event: AgentStreamEvent) {
    this.emit({ ...event, ...(this.turns.id ? { turnId: this.turns.id } : {}) });
  }
  async *streamHistory() {
    await this.reconnectIfExited();
    const history = new V2Timeline(false);
    const events: AgentStreamEvent[] = [];
    await history.messages(await messages(this.client, this.id), (event) => {
      events.push(event);
    });
    yield* events;
  }
  async getRuntimeInfo() {
    await this.reconnectIfExited();
    this.info = await this.client.session.get({ sessionID: this.id });
    this.publishSessionTitle(this.info.title);
    return {
      provider: "opencode",
      sessionId: this.id,
      model: this.info.model ? `${this.info.model.providerID}/${this.info.model.id}` : null,
      modeId: this.info.agent ?? null,
      thinkingOptionId: this.info.model?.variant ?? null,
    };
  }
  async getAvailableModes() {
    return this.modes;
  }
  async getCurrentMode() {
    return this.info.agent ?? null;
  }
  async setMode(modeId: string) {
    await this.reconnectIfExited();
    await this.client.session.switchAgent({ sessionID: this.id, agent: modeId });
    this.info.agent = modeId;
    this.config.modeId = modeId;
    this.emit({
      type: "mode_changed",
      provider: "opencode",
      currentModeId: modeId,
      availableModes: this.modes,
    });
  }
  async setDaemonAppendSystemPrompt(
    prompt: string | null,
    workflowModeId?: string | null,
  ): Promise<void> {
    await this.reconnectIfExited();
    this.config.daemonAppendSystemPrompt = prompt ?? undefined;
    this.config.workflowModeId = workflowModeId ?? undefined;
    const system = composeSystemPromptParts(
      this.config.systemPrompt,
      this.config.daemonAppendSystemPrompt,
    );
    if (system) {
      await this.client.session.instructions.entry.put({
        sessionID: this.id,
        key: "paseo",
        value: system,
      });
    } else {
      await this.client.session.instructions.entry.remove({
        sessionID: this.id,
        key: "paseo",
      });
    }
  }
  async setModel(model: string | null) {
    await this.reconnectIfExited();
    const location = { directory: this.config.cwd };
    const selected = model ? modelRef(model) : (await this.client.model.default({ location })).data;
    if (!selected) throw new Error("OpenCode has no default model");
    const catalog = await this.client.model.list({ location });
    const target = catalog.data.find(
      (entry) =>
        entry.enabled && entry.providerID === selected.providerID && entry.id === selected.id,
    );
    if (!target)
      throw new Error(`OpenCode model unavailable: ${selected.providerID}/${selected.id}`);
    const retainedVariant = this.config.thinkingOptionId;
    const variant =
      retainedVariant !== "default" && target.variants.some((entry) => entry.id === retainedVariant)
        ? retainedVariant
        : undefined;
    const nextModel = {
      id: selected.id,
      providerID: selected.providerID,
      ...(variant ? { variant } : {}),
    };
    await this.client.session.switchModel({ sessionID: this.id, model: nextModel });
    this.info.model = nextModel;
    this.config.model = model ?? undefined;
    this.config.thinkingOptionId = variant;
    this.emit({
      type: "thinking_option_changed",
      provider: "opencode",
      thinkingOptionId: variant ?? null,
    });
    this.emit({
      type: "model_changed",
      provider: "opencode",
      runtimeInfo: {
        provider: "opencode",
        sessionId: this.id,
        model: `${selected.providerID}/${selected.id}`,
        modeId: this.info.agent ?? null,
        thinkingOptionId: variant ?? null,
      },
    });
    return { model: `${selected.providerID}/${selected.id}` };
  }

  async setThinkingOption(variant: string | null) {
    await this.reconnectIfExited();
    const model = this.info.model;
    if (!model) throw new Error("Select an OpenCode model before changing its variant");
    await this.client.session.switchModel({
      sessionID: this.id,
      model: { id: model.id, providerID: model.providerID, ...(variant ? { variant } : {}) },
    });
    this.config.thinkingOptionId = variant ?? undefined;
    this.info = await this.client.session.get({ sessionID: this.id });
    this.emit({ type: "thinking_option_changed", provider: "opencode", thinkingOptionId: variant });
  }
  /** The agent manager sends one apply at a time, so a failed one restores exactly what it changed. */
  async applyOptions(options: ProviderOptions): Promise<void> {
    assertChangesAreLive({
      provider: "opencode",
      patch: options,
      current: this.config.providerOptions,
      live: ["auto_accept"],
    });
    const next = validateProviderOptions(
      "opencode",
      OpenCodeProviderOptionsSchema,
      applyProviderOptionsPatch({ options: this.config.providerOptions, patch: options }),
    );
    if (!("auto_accept" in options)) return;
    const value = next?.auto_accept === true;
    const previous = this.config.providerOptions;
    this.config.providerOptions = { ...previous, auto_accept: value };
    try {
      if (value && !this.config.toolPolicy)
        for (const request of this.permissions.list())
          if (request.kind !== "question")
            await this.respondToPermission(request.id, { behavior: "allow" });
    } catch (error) {
      // A rejected apply stores nothing, so the running session keeps asking as it did.
      this.config.providerOptions = previous;
      throw error;
    }
  }
  async listCommands() {
    await this.reconnectIfExited();
    return commands(this.client, this.config.cwd);
  }
  describePersistence(): AgentPersistenceHandle {
    const title = this.info.title?.trim();
    return {
      provider: "opencode",
      sessionId: this.id,
      nativeHandle: this.id,
      metadata: {
        ...this.config,
        ...(title ? { title } : {}),
      },
    };
  }
  /**
   * Reports an OpenCode session title that replaced the prompt the session
   * started with.
   */
  observeSessionTitle(listener: (title: string) => void): void {
    this.titleListener = listener;
    this.publishSessionTitle(this.info.title);
  }
  private publishSessionTitle(title: string | null | undefined): void {
    const normalized = title?.trim() ?? "";
    if (!normalized || !this.titleListener || normalized === this.baselineTitle) return;
    if (normalized === this.lastPublishedTitle) return;
    this.lastPublishedTitle = normalized;
    this.titleListener(normalized);
  }
  run(prompt: AgentPromptInput, options?: AgentRunOptions) {
    return runProviderTurn({
      prompt,
      runOptions: options,
      startTurn: this.startTurn.bind(this),
      subscribe: this.subscribe.bind(this),
      getSessionId: () => this.id,
      reduceFinalText: ({ current, item }) =>
        item.type === "assistant_message" ? current + item.text : current,
    });
  }
  async startTurn(prompt: AgentPromptInput, options?: AgentRunOptions) {
    await this.reconnectIfExited();
    await this.connection.bindSession(this.id, this.config.cwd);
    return this.turns.startTurn(prompt, options);
  }
  steerActiveTurn(prompt: AgentPromptInput, options: SteerActiveTurnOptions): Promise<SteerResult> {
    return this.turns.steerActiveTurn(prompt, options);
  }
  stopBackgroundWork(id: string) {
    return this.background.stopItem(id);
  }
  getBackgroundWorkOutput(id: string) {
    return this.background.readOutput(id);
  }
  interrupt() {
    return this.turns.interrupt();
  }
  async revertBoth(input: { messageId: string }) {
    await this.interrupt();
    await this.reconnectIfExited();
    await this.client.session.revert.stage({
      sessionID: this.id,
      messageID: input.messageId,
      files: true,
    });
    await this.client.session.revert.commit({ sessionID: this.id });
  }
  getPendingPermissions() {
    return [...this.permissions.list(), ...this.elicits.getPendingPermissions()];
  }
  async respondToPermission(requestId: string, response: AgentPermissionResponse) {
    if (this.elicits.hasWithdrawn(requestId))
      throw new Error(`MCP elicitation request '${requestId}' has expired`);
    if (this.elicits.respondToPermission(requestId, response)) return;
    await this.reconnectIfExited();
    const deniesOwnRequest =
      response.behavior === "deny" && this.permissions.isOwnedBy(requestId, this.id);
    await this.permissions.respondToPermission(requestId, response);
    if (deniesOwnRequest) this.turns.requestDenied();
  }
  private async reconcileSnapshot() {
    const [info, history] = await Promise.all([
      this.client.session.get({ sessionID: this.id }),
      messages(this.client, this.id),
    ]);
    this.info = info;
    this.publishSessionTitle(info.title);
    this.history = history;
    await this.timeline.messages(history, (event) => this.emitTimeline(event));
    await this.permissions.reconcile(this.id);
  }
  private async reconcile() {
    this.dirty = true;
    this.sync = this.sync.catch(() => undefined).then(() => this.drainReconciliation());
    return this.sync;
  }
  private async drainReconciliation() {
    while (this.dirty && !this.closed) {
      this.dirty = false;
      await this.reconcileSnapshot();
    }
  }
  private async reconcileConnection() {
    await this.connection.bindSession(this.id, this.config.cwd);
    // Session environments are process-local. Reapply this agent's snapshot before
    // reconciling a new connection, including event-stream reconnections.
    if (this.launchEnv)
      await this.client.session.environment({ sessionID: this.id, variables: this.launchEnv });
    await this.reconcile();
    await this.children.reconcile(this.id);
    await this.turns.reconcile();
  }
  private scheduleReconcile() {
    if (this.refreshTimer || this.closed) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      void this.reconcile().catch((error: unknown) =>
        this.logger.warn(
          { error: toDiagnosticErrorMessage(error) },
          "OpenCode reconciliation failed",
        ),
      );
    }, 25);
  }
  private noteProviderRetry(
    event: Extract<import("@opencode/client").OpenCodeEvent, { type: "session.status" }>,
  ): void {
    if (event.data.status.type !== "retry") return;
    const status = event.data.status;
    const message = status.message.trim();
    this.logger.warn(
      {
        sessionId: this.id,
        model: this.config.model,
        attempt: status.attempt,
        message: message || undefined,
      },
      "OpenCode is retrying the provider before the turn finishes",
    );
    this.emitTimeline({
      type: "timeline",
      provider: "opencode",
      transient: true,
      item: {
        type: "error",
        message: message
          ? `Provider retry (attempt ${status.attempt}): ${message}`
          : `Provider retry (attempt ${status.attempt})`,
      },
    });
  }
  private observeOwnEvent(event: import("@opencode/client").OpenCodeEvent) {
    if (event.type === "form.created" && event.data.form.sessionID === this.id) {
      this.scheduleReconcile();
      return;
    }
    if (!("sessionID" in event.data) || event.data.sessionID !== this.id) return;
    if (event.type === "session.renamed") {
      // The rename is the generated title. Publishing it here does not wait for
      // a later session read, which can still be the prompt the session opened with.
      this.info = { ...this.info, title: event.data.title };
      this.publishSessionTitle(event.data.title);
      this.scheduleReconcile();
      return;
    }
    if (event.type === "session.text.started" || event.type === "session.reasoning.started") {
      this.turns.noteModelResponse();
      if (event.type === "session.text.started" && this.turns.hasStructuredOutput) return;
      this.timeline.startPart({
        ...event.data,
        type: event.type === "session.text.started" ? "text" : "reasoning",
      });
      return;
    }
    if (event.type === "session.status" && event.data.status.type === "retry") {
      this.noteProviderRetry(event);
      return;
    }
    if (event.type === "session.text.delta" || event.type === "session.reasoning.delta") {
      const isText = event.type === "session.text.delta";
      // A structured-output turn supplies its answer through a tool, so streamed
      // prose is not part of the result and must not reach the timeline.
      if (isText && this.turns.hasStructuredOutput) return;
      const streamed = this.timeline.delta({
        assistantMessageID: event.data.assistantMessageID,
        ordinal: event.data.ordinal,
        delta: event.data.delta,
        type: isText ? "text" : "reasoning",
      });
      if (streamed) this.emitTimeline(streamed);
      return;
    }
    this.trackToolCall(event);
    this.permissions.observe(event);
    this.usage.observe(event);
    this.turns.observe(event);
    this.scheduleReconcile();
  }
  private async consume(ready: () => void, fail: (error: unknown) => void) {
    const signal = AbortSignal.any([this.abort.signal, this.streamAbort.signal]);
    let connected = false;
    while (!this.closed && !signal.aborted) {
      try {
        for await (const event of this.client.event.subscribe({ signal })) {
          if (this.closed || signal.aborted) return;
          if (event.type === "server.connected") {
            this.timeline.resetStreams();
            await this.reconcileConnection();
            signal.throwIfAborted();
            this.background.start(this.client);
            connected = true;
            ready();
          }
          this.background.observe(event);
          await this.children.observe(event);
          this.observeOwnEvent(event);
        }
        if (!connected) throw new Error("OpenCode event stream ended before connecting");
      } catch (error) {
        if (this.closed || signal.aborted) return;
        if (!connected) {
          fail(error);
          return;
        }
        this.logger.warn(
          { error: toDiagnosticErrorMessage(error) },
          "OpenCode event stream interrupted; reconciling on reconnect",
        );
      }
      this.background.disconnect();
      await delay(100, undefined, { signal }).catch(() => undefined);
    }
  }
  async canStopRuntime(): Promise<boolean> {
    if (this.closed || this.exited || this.reconnecting || this.turns.id || this.dirty)
      return false;
    const request = { signal: AbortSignal.timeout(10_000) };
    // Active executions are server-wide. Releasing the last lease must not stop an
    // autonomous execution merely because it belongs to another session or location.
    if (Object.keys(await this.client.session.active(request)).length > 0) return false;
    const family = new Map([[this.info.id, this.info]]);
    const directories = new Set<string>();
    for (const info of family.values()) {
      if ((await this.client.session.inbox.list({ sessionID: info.id }, request)).length)
        return false;
      directories.add(info.location.directory);
      let cursor: string | undefined;
      do {
        const page = await this.client.session.list(
          { ...(cursor ? { cursor } : { parentID: info.id }), limit: 100 },
          request,
        );
        for (const child of page.data) {
          if (child.parentID !== info.id) continue;
          family.set(child.id, child);
        }
        cursor = page.cursor.next ?? undefined;
      } while (cursor);
    }
    for (const directory of directories) {
      const shells = await this.client.shell.list({ location: { directory } }, request);
      if (shells.data.some((shell) => shell.status === "running")) return false;
    }
    return !this.turns.id && !this.dirty;
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.abort.abort();
    this.elicits.declineAll();
    for (const token of this.routedTokens.keys()) {
      await openCodeElicitationRouter
        .release({ token, sessionId: this.id })
        .catch((error: unknown) =>
          this.logger.warn({ error }, "Could not release OpenCode elicitation registration"),
        );
    }
    this.routedTokens.clear();
    this.turns.close();
    this.streamAbort.abort();
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.background.disconnect();
    await this.stream;
    await this.reconnecting?.catch(() => undefined);
    await this.sync.catch(() => undefined);
    await this.connection
      .unbindSession(this.id, this.config.cwd)
      .catch((error: unknown) =>
        this.logger.warn({ error }, "Could not unbind the OpenCode Paseo bridge"),
      );
    this.unbind?.();
    try {
      if (!this.persist) await this.client.session.remove({ sessionID: this.id });
    } finally {
      await this.connection.release();
    }
    this.listeners.clear();
  }
}

/** OpenCode's own config shape for one MCP server (local or remote). */
type OpenCodeMcpConfig =
  | {
      type: "local";
      command: string[];
      cwd?: string;
      environment?: Record<string, string>;
      codemode?: boolean;
      /** OpenCode's per-request timeouts for this server, in milliseconds. */
      timeout?: OpenCodeMcpTimeouts;
    }
  | {
      type: "remote";
      url: string;
      headers?: Record<string, string>;
      oauth?: false;
      codemode?: boolean;
      timeout?: OpenCodeMcpTimeouts;
    };

/** How long OpenCode waits on this server, per request kind. */
interface OpenCodeMcpTimeouts {
  startup?: number;
  catalog?: number;
  execution?: number;
}

function fromOpenCodeMcpConfig(config: OpenCodeMcpConfig): HarnessMcpServerConfig {
  const codemode = typeof config.codemode === "boolean" ? { codemode: config.codemode } : {};
  if (config.type === "local") {
    const [command, ...args] = config.command;
    return {
      type: "stdio",
      command: command ?? "",
      ...(args.length ? { args } : {}),
      ...(config.cwd ? { cwd: config.cwd } : {}),
      ...(config.environment ? { env: config.environment } : {}),
      ...codemode,
    };
  }
  return {
    type: "http",
    url: config.url,
    ...(config.headers ? { headers: config.headers } : {}),
    ...codemode,
  };
}

/**
 * Room OpenCode gives one shim-backed call to answer.
 *
 * The shim is what enforces the real budget, and it pauses that budget while a
 * person reads the card. OpenCode's own timeout has to outlast the longest
 * confirmation, or it cuts the call the person is about to release.
 */
const MCP_CONFIRMATION_CALL_TIMEOUT_MS = HUB_ELICITATION_TIMEOUT_MS + 60_000;

function toOpenCodeMcpConfig(
  config: HarnessMcpServerConfig,
  options?: { timeoutMs?: number },
): OpenCodeMcpConfig {
  // OpenCode defaults dynamically added MCP servers to Code Mode. Preserve the
  // original visibility: config-file servers are direct tools unless they
  // explicitly asked for Code Mode.
  const codemode = config.codemode ?? false;
  const timeout =
    options?.timeoutMs === undefined ? {} : { timeout: { execution: options.timeoutMs } };
  if (config.type === "stdio") {
    return {
      type: "local",
      command: [config.command, ...(config.args ?? [])],
      ...(config.cwd ? { cwd: config.cwd } : {}),
      ...(config.env ? { environment: config.env } : {}),
      codemode,
      ...timeout,
    };
  }
  return {
    type: "remote",
    url: config.url,
    ...(config.headers ? { headers: config.headers } : {}),
    oauth: false,
    codemode,
    ...timeout,
  };
}
