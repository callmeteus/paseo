import { decorateOpenCodeV2Env, materializeOpenCodeV2Plugin } from "../bridge.js";
import { resolvePaseoHome } from "../../../../paseo-home.js";
import { OpenCode } from "@opencode/client";
import type { V2Api } from "./api.js";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import type { Logger } from "pino";
import type { LaunchWrap } from "../../../../../utils/launch-wrap.js";
import { spawnProcess, waitForSpawnedPid } from "../../../../../utils/spawn.js";
import { terminateWithTreeKill } from "../../../../../utils/tree-kill.js";
import {
  createProviderEnvSpec,
  resolveProviderLaunch,
  type ProviderRuntimeSettings,
} from "../../../provider-launch-config.js";
import type { ManagedProcessRegistry } from "../../../../managed-processes/managed-processes.js";
import { resolveOpenCodeHomeDir } from "../paths.js";
import { AbortGroup } from "./abort-scope.js";
import { raceProviderRefreshAbort } from "../../../provider-refresh-deadline.js";
import { resolveExternalOpenCodeServer, type ExternalOpenCodeServer } from "./external-server.js";
import {
  processEnvironmentOverrides,
  selectOpenCodeService,
  type OpenCodeServiceSelection,
} from "./service-selection.js";
import { bridgeBindings, connectSharedService } from "./shared-service.js";
import {
  hasManagedBridge,
  openCodeConfigDirectory,
  provisionLocalBridge,
} from "./bridge-provisioning.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { OpenCodeBridge } from "../bridge.js";

export interface V2Connection {
  client: V2Api;
  release(): Promise<void>;
  retain(): V2Connection;
  /** True when releasing this lease would stop the server, with every execution inside it. */
  releaseStopsServer(): boolean;
  bindSession(sessionId: string, cwd: string): Promise<void>;
  unbindSession(sessionId: string, cwd: string): Promise<void>;
  refreshLocation(cwd: string, signal?: AbortSignal): Promise<void>;
  readonly exited: Promise<Error>;
  /** Shared/external services must not have their MCP state mutated by Paseo. */
  readonly serviceKind: "owned" | "dedicated" | "discovered" | "external";
  /** Identifies the underlying OpenCode process so shared sessions share tokens. */
  readonly id: string;
}
interface Generation {
  client: V2Api;
  users: number;
  stop(): Promise<void>;
  exited: Promise<Error>;
  /** External servers outlive this runtime, so release must not stop them. */
  persistent?: boolean;
  id: string;
  bindSession(sessionId: string, cwd: string): Promise<void>;
  unbindSession(sessionId: string, cwd: string): Promise<void>;
  refreshLocation(cwd: string, signal?: AbortSignal): Promise<void>;
}
export interface V2RuntimeOptions {
  logger: Logger;
  settings?: ProviderRuntimeSettings;
  managedProcesses?: ManagedProcessRegistry;
  externalServer?: ExternalOpenCodeServer;
  selection?: OpenCodeServiceSelection;
  bridge?: OpenCodeBridge;
}

/** A server started for one caller alone, behind its wrap and with its launch environment. */
export interface V2DedicatedLaunch {
  wrap?: LaunchWrap;
  env: Record<string, string> | undefined;
}

export interface V2RuntimeAcquireOptions {
  fresh?: boolean;
  signal?: AbortSignal;
  /** Start a server for this caller alone. Other callers never share it. */
  dedicated?: V2DedicatedLaunch;
  /** Only reads stored data, so every such caller can share one helper process. */
  readOnly?: boolean;
}

const OPENCODE_HELPER_TAIL_LINES = 20;
const OPENCODE_HELPER_TAIL_LINE_CHARS = 400;

/** Drops provider credentials before a helper line reaches the daemon log. */
function redactHelperLine(line: string): string {
  return line.replace(/[A-Za-z0-9_-]{24,}/g, "***").slice(0, OPENCODE_HELPER_TAIL_LINE_CHARS);
}

// The runtime owns a credential for each subprocess; sessions only receive its authenticated client.
export class V2Runtime {
  private current: Promise<Generation> | null = null;
  private reader: Promise<Generation> | null = null;
  private generations = new Set<Generation>();
  private starts = new Set<Promise<Generation>>();
  private closed = false;
  private readonly selection: Promise<OpenCodeServiceSelection>;

  constructor(private readonly options: V2RuntimeOptions) {
    this.selection = options.selection
      ? Promise.resolve(options.selection)
      : selectOpenCodeService({
          explicit:
            options.externalServer ??
            resolveExternalOpenCodeServer({
              ...globalThis.process.env,
              ...options.settings?.env,
            }),
          env: options.settings?.env,
        });
  }

  async acquire(input: V2RuntimeAcquireOptions = {}): Promise<V2Connection> {
    if (this.closed) throw new Error("OpenCode runtime is closed");
    input.signal?.throwIfAborted();
    this.assertBridgePort();
    const selection = await raceProviderRefreshAbort(input.signal, this.selection);
    const pending = this.pendingFor(input, selection);
    let generation: Generation;
    try {
      generation = await raceProviderRefreshAbort(input.signal, pending);
    } catch (error) {
      this.forget(pending);
      if (input.signal?.aborted) {
        void pending
          .then(async (started) => {
            if (started.users !== 0) return undefined;
            this.generations.delete(started);
            await started.stop();
            return undefined;
          })
          .catch((cleanupError: unknown) => {
            this.options.logger.warn(
              { error: String(cleanupError) },
              "OpenCode canceled startup cleanup failed",
            );
          });
      }
      throw error;
    }
    if (!this.generations.has(generation)) {
      this.forget(pending);
      throw new Error("OpenCode helper server exited");
    }
    const connection = this.lease(generation, pending, this.connectionKind(input, selection));
    if (input.signal?.aborted || this.closed) {
      await connection.release();
      input.signal?.throwIfAborted();
      throw new Error("OpenCode runtime is closed");
    }
    return connection;
  }

  private pendingFor(
    input: V2RuntimeAcquireOptions,
    selection: OpenCodeServiceSelection,
  ): Promise<Generation> {
    if (input.dedicated) {
      if (selection.kind === "explicit") {
        throw new Error(
          "OpenCode is configured to use an existing server, so Paseo cannot start it behind a launch wrap",
        );
      }
      return this.startTracked(input.dedicated);
    }
    if (selection.kind === "owned") {
      this.current ??= this.startTracked();
      return this.current;
    }
    const needsIsolation = this.needsIsolation();
    if (selection.kind === "discovered" && needsIsolation) {
      // Opening an old chat must not cost one helper (and its MCP servers) per chat.
      if (input.readOnly) {
        this.reader ??= this.startTracked(undefined, true);
        return this.reader;
      }
      // A discovered service is shared with sessions this agent does not own. Custom MCP
      // and process environment are location-scoped, so they cannot be applied there.
      this.options.logger.info(
        { url: selection.server.url },
        "Discovered OpenCode service cannot run custom MCP; starting an isolated helper",
      );
      return this.startTracked({ env: this.options.settings?.env }, true);
    }
    if (selection.kind === "explicit") this.assertExplicitConfiguration();
    this.current ??= this.startTracked();
    return this.current;
  }

  private needsIsolation(): boolean {
    return processEnvironmentOverrides(this.options.settings?.env).length > 0;
  }

  private assertBridgePort(): void {
    const port = this.options.settings?.env?.PASEO_OPENCODE_BRIDGE_PORT;
    if (!port || !this.options.bridge) return;
    const actual = new URL(this.options.bridge.sharedV2Connection().baseUrl).port;
    if (Number(port) !== Number(actual))
      throw new Error("PASEO_OPENCODE_BRIDGE_PORT changed; restart Paseo to apply the bridge port");
  }

  // Discovery skips a service that cannot honor the provider environment; an explicit one cannot be skipped.
  private assertExplicitConfiguration(): void {
    const overrides = processEnvironmentOverrides(this.options.settings?.env);
    if (overrides.length)
      throw new Error(
        `OpenCode provider environment configures the server process and cannot be used with an existing OpenCode server: ${overrides.join(", ")}.`,
      );
  }

  private connectionKind(
    input: V2RuntimeAcquireOptions,
    selection: OpenCodeServiceSelection,
  ): "owned" | "dedicated" | "discovered" | "external" {
    if (selection.kind === "explicit") return "external";
    if (input.dedicated || (selection.kind === "discovered" && this.needsIsolation())) {
      return "dedicated";
    }
    if (selection.kind === "owned") return "owned";
    return "discovered";
  }

  private lease(
    generation: Generation,
    pending: Promise<Generation>,
    serviceKind: "owned" | "dedicated" | "discovered" | "external",
  ): V2Connection {
    if (this.closed || !this.generations.has(generation))
      throw new Error("OpenCode helper server is no longer running");
    generation.users += 1;
    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      generation.users -= 1;
      if (generation.users !== 0) return;
      if (generation.persistent) return;
      if (this.current === pending) return;
      if (this.reader === pending) this.reader = null;
      this.generations.delete(generation);
      await generation.stop();
    };
    return {
      client: generation.client,
      release,
      retain: () => this.lease(generation, pending, serviceKind),
      releaseStopsServer: () => !released && generation.users === 1 && this.current !== pending,
      bindSession: generation.bindSession,
      unbindSession: generation.unbindSession,
      refreshLocation: generation.refreshLocation,
      exited: generation.exited,
      serviceKind,
      id: generation.id,
    };
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    await Promise.allSettled(this.starts);
    await Promise.all(
      [...this.generations]
        .filter((generation) => !generation.persistent)
        .map((generation) => generation.stop()),
    );
    this.generations.clear();
    this.current = null;
    this.reader = null;
  }

  private forget(pending: Promise<Generation>): void {
    if (this.current === pending) this.current = null;
    if (this.reader === pending) this.reader = null;
  }

  private startTracked(dedicated?: V2DedicatedLaunch, forceOwned = false): Promise<Generation> {
    const pending = this.start(dedicated, forceOwned);
    this.starts.add(pending);
    void pending.then(
      (generation) =>
        generation.exited.then(() => {
          this.forget(pending);
          return undefined;
        }),
      () => this.forget(pending),
    );
    void pending.then(
      () => this.starts.delete(pending),
      () => this.starts.delete(pending),
    );
    return pending;
  }

  // eslint-disable-next-line complexity -- merge: combined two implementations
  private async start(
    dedicated: V2DedicatedLaunch | undefined,
    forceOwned = false,
  ): Promise<Generation> {
    const selection = await this.selection;
    if (dedicated && selection.kind === "explicit")
      throw new Error(
        "OpenCode is configured to use an existing server, so Paseo cannot start it behind a launch wrap",
      );
    // A discovered server is only a preference; a wrapped caller gets a server Paseo starts.
    if (selection.kind !== "owned" && !dedicated && !forceOwned) {
      const generation: Generation = {
        id: randomUUID(),
        ...(await connectSharedService(selection, this.options)),
        users: 0,
        persistent: selection.kind === "explicit",
      };
      this.generations.add(generation);
      return generation;
    }

    const { settings, managedProcesses, logger } = this.options;
    const launch = await resolveProviderLaunch({
      commandConfig: settings?.command,
      defaultBinary: "opencode",
    });
    const cwd = resolveOpenCodeHomeDir();
    await mkdir(cwd, { recursive: true });
    const password = randomBytes(32).toString("base64url");
    const inheritedConfig = globalThis.process.env.OPENCODE_CONFIG_CONTENT;
    const configured = {
      ...(inheritedConfig ? { OPENCODE_CONFIG_CONTENT: inheritedConfig } : {}),
      ...settings?.env,
      ...dedicated?.env,
    };
    const bridge = this.options.bridge;
    const plugin = bridge
      ? await bridge.materializeV2Plugin()
      : await materializeOpenCodeV2Plugin(resolvePaseoHome());
    const globalConfig = openCodeConfigDirectory({ ...globalThis.process.env, ...configured });
    const managed = await hasManagedBridge(globalConfig);
    if (managed && bridge)
      await provisionLocalBridge({
        configDirectory: globalConfig,
        artifact: path.join(fileURLToPath(plugin), "server.js"),
      });
    const decorated = managed
      ? configured
      : decorateOpenCodeV2Env(configured, plugin, bridge ? {} : { mode: "structured-only" });
    const args = [...launch.args, "serve", "--hostname", "127.0.0.1", "--port", "0"];
    const process = spawnProcess(launch.command, args, {
      cwd,
      detached: globalThis.process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      wrap: dedicated?.wrap,
      ...createProviderEnvSpec({
        runtimeSettings: settings,
        overlays: [{ ...decorated, OPENCODE_PASSWORD: password }],
      }),
    });
    const requestAbort = new AbortGroup();
    const startedAt = Date.now();
    // The helper writes its own diagnostics to stderr; keep a small tail so a
    // crash report says why instead of only an exit code.
    const outputTail: string[] = [];
    const rememberOutput = (chunk: Buffer) => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        if (!line.trim()) continue;
        outputTail.push(redactHelperLine(line));
        if (outputTail.length > OPENCODE_HELPER_TAIL_LINES) outputTail.shift();
      }
    };
    process.stdout?.on("data", rememberOutput);
    process.stderr?.on("data", rememberOutput);
    let intentionalStop = false;
    const exited = new Promise<Error>((resolve) =>
      process.once("exit", (code, signal) => {
        if (!intentionalStop) {
          logger.error(
            {
              code,
              signal,
              provider: "opencode",
              uptimeMs: Date.now() - startedAt,
              outputTail: [...outputTail],
            },
            "OpenCode helper server exited unexpectedly",
          );
        }
        const error = new Error(`OpenCode helper server exited (${code})`);
        requestAbort.abort(error);
        resolve(error);
      }),
    );
    let stopped: Promise<void> | undefined;
    const record = managedProcesses
      ? waitForSpawnedPid(process).then((pid) =>
          pid === null
            ? null
            : managedProcesses
                .record({
                  owner: { provider: "opencode", kind: "helper-server" },
                  pid,
                  command: launch.command,
                  args,
                })
                .catch((error: unknown) => {
                  logger.warn({ error }, "Could not record OpenCode helper process");
                  return null;
                }),
        )
      : Promise.resolve(null);
    const stop = () => {
      stopped ??= (async () => {
        intentionalStop = true;
        await terminateWithTreeKill(process, { gracefulTimeoutMs: 5_000, forceTimeoutMs: 1_000 });
        const entry = await record;
        if (entry) await managedProcesses?.remove(entry.id);
      })();
      return stopped;
    };
    const deadline = Date.now() + 30_000;
    try {
      const url = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () => finish(new Error("OpenCode v2 server startup timed out after 30s")),
          30_000,
        );
        let buffer = "";
        const finish = (result: string | Error) => {
          clearTimeout(timer);
          process.stdout?.off("data", onData);
          process.off("error", onError);
          process.off("exit", onExit);
          if (result instanceof Error) reject(result);
          else resolve(result);
        };
        const onData = (chunk: Buffer) => {
          buffer = (buffer + chunk.toString()).slice(-8192);
          const match = buffer.match(/server listening on (http:\/\/127\.0\.0\.1:\d+)(?:\r?\n)/);
          if (match) finish(match[1]);
        };
        const onError = (error: Error) => finish(error);
        const onExit = (code: number | null) =>
          finish(new Error(`OpenCode v2 server exited during startup (${code})`));
        process.stdout?.on("data", onData);
        process.once("error", onError);
        process.once("exit", onExit);
      });
      const client = OpenCode.make({
        baseUrl: url,
        headers: {
          Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
        },
        fetch: requestAbort.createFetch(),
      });
      await client.server.info({ signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())) });
      const generation: Generation = {
        id: randomUUID(),
        client,
        users: 0,
        stop,
        exited,
        ...bridgeBindings(client, bridge),
      };
      this.generations.add(generation);
      process.once("exit", () => {
        this.generations.delete(generation);
        void stop().catch((error: unknown) =>
          logger.warn({ error }, "OpenCode process cleanup failed"),
        );
      });
      return generation;
    } catch (error) {
      await stop();
      throw error;
    }
  }
}
