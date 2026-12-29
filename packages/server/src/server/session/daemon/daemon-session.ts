import type { createDaemonListeners } from "../../listeners.js";
import type { DaemonConfigStore } from "../../daemon-config-store.js";
import type { RelayCaller, RelayControl } from "../../relay-control.js";
import { RelaySettingsError } from "../../relay-settings.js";
import type pino from "pino";
import type { ProviderAvailability } from "../../agent/agent-manager.js";
import type {
  DaemonClientsSnapshot,
  SessionInboundMessage,
  SessionOutboundMessage,
} from "../../messages.js";
import type { SessionDelivery } from "../owned-subscriptions/index.js";
import { getPidLockInfo } from "../../pid-lock.js";
import { readUnconfirmedTerminalCleanup } from "../../../terminal/terminal-worker-reaper.js";
import { generateLocalPairingOffer } from "../../pairing-offer.js";
import {
  collectDaemonDiagnostics,
  type DaemonWebSocketRuntimeDiagnosticSnapshot,
} from "./diagnostics.js";
import { DaemonSelfUpdateSessionController } from "./daemon-self-update-session-controller.js";
import type { ManagedAgent } from "../../agent/agent-manager.js";
import type { PersistedProjectRecord, PersistedWorkspaceRecord } from "../../workspace-registry.js";
import type { HubRelationshipManagement } from "../../hub/relationship-controller.js";
import { daemonHubLocalInstaller, type HubLocalInstaller } from "../../hub/local-install.js";
import type { DaemonConfigReloadResult } from "../../daemon-config-store.js";
import type { ApiTokenStore } from "../../api-tokens.js";
import {
  DaemonPasswordError,
  type DaemonPasswordStatus,
} from "../../auth/daemon-password-store.js";
import { PermissionCeilingError, type DaemonPermission } from "../../authorization/index.js";

export interface DaemonRuntimeConfig {
  listen: string | null;
  worktreesRoot?: string;
  appBaseUrl?: string;
  desktopManaged?: boolean;
  /** Origin other machines reach this computer's local Hub on, from `hub.publicOrigin`. */
  hubPublicOrigin?: string;
  apiTokens?: ApiTokenStore;
  getListenStatus?: (
    localEndpoint?: string,
  ) =>
    | ReturnType<ReturnType<typeof createDaemonListeners>["status"]>
    | Promise<ReturnType<ReturnType<typeof createDaemonListeners>["status"]>>;
  isTailscaleEndpoint?: (localEndpoint?: string) => boolean;
  setTailscaleEnabled?: DaemonConfigStore["setTailscaleEnabled"];
  /** Null when this daemon cannot use a relay. */
  relay: RelayControl | null;
}

export interface DaemonSessionHost {
  emit(msg: SessionOutboundMessage): void;
  emitLifecycleIntent(intent: {
    type: "restart";
    clientId: string;
    requestId: string;
    reason: string;
    keepTerminals: boolean;
  }): void;
}

export interface DaemonPasswordChangeOutcome {
  passwordConfigured: boolean;
  disconnectedSessionCount: number;
  /** The saved sign-in stored for the calling device during the change. */
  enrolledCredentialId: string | null;
}

export interface DaemonSessionOptions {
  host: DaemonSessionHost;
  clientId: string;
  paseoHome: string;
  serverId: string | undefined;
  daemonVersion: string | undefined;
  daemonRuntimeConfig: DaemonRuntimeConfig | undefined;
  listAgents: () => ManagedAgent[];
  listProjects: () => Promise<PersistedProjectRecord[]>;
  countWorkspaces: () => Promise<number>;
  listActiveWorkspaces: () => Promise<PersistedWorkspaceRecord[]>;
  listProviderAvailability: (options?: {
    forceRefresh?: boolean;
  }) => Promise<ProviderAvailability[]>;
  /** Why this host's terminals cannot be served (held by a newer Paseo's worker), if so. */
  getTerminalsUnavailable?: () => string | null;
  getWebSocketRuntimeMetrics?: () => DaemonWebSocketRuntimeDiagnosticSnapshot | null;
  getObservationMetrics?: () => Record<string, number>;
  listConnectedClients?: (options?: { includeInternal?: boolean }) => DaemonClientsSnapshot;
  observeConnectedClients?: (listener: () => void) => () => void;
  getPasswordStatus?: () => DaemonPasswordStatus;
  setDaemonPassword?: (input: {
    password: string | null;
    currentPassword?: string;
  }) => Promise<DaemonPasswordChangeOutcome>;
  logger: pino.Logger;
  getPermissions: () => readonly DaemonPermission[];
  hubRelationships?: HubRelationshipManagement;
  hubLocalInstaller?: HubLocalInstaller;
  reloadConfig: () => Promise<DaemonConfigReloadResult>;
}

/**
 * A client's read surface for the daemon process itself: its runtime status
 * (pid-lock start time, listen address, relay config, provider availability) and
 * a fresh local pairing offer for connecting a new client. Owns the `daemon.*`
 * RPCs. Reaches no state beyond the never-mutated runtime values injected at
 * construction and the outbound channel.
 */
export class DaemonSession {
  private readonly host: DaemonSessionHost;
  private readonly clientId: string;
  private readonly paseoHome: string;
  private readonly serverId: string | undefined;
  private readonly daemonVersion: string | undefined;
  private readonly daemonRuntimeConfig: DaemonRuntimeConfig | undefined;
  private readonly listAgents: () => ManagedAgent[];
  private readonly listProjects: () => Promise<PersistedProjectRecord[]>;
  private readonly countWorkspaces: () => Promise<number>;
  private readonly listActiveWorkspaces: () => Promise<PersistedWorkspaceRecord[]>;
  private readonly listProviderAvailability: (options?: {
    forceRefresh?: boolean;
  }) => Promise<ProviderAvailability[]>;
  private readonly getTerminalsUnavailable: () => string | null;
  private readonly getWebSocketRuntimeMetrics: () => DaemonWebSocketRuntimeDiagnosticSnapshot | null;
  private readonly getObservationMetrics: DaemonSessionOptions["getObservationMetrics"];
  private readonly listConnectedClients: DaemonSessionOptions["listConnectedClients"];
  private readonly observeConnectedClients: DaemonSessionOptions["observeConnectedClients"];
  private readonly getPasswordStatus: DaemonSessionOptions["getPasswordStatus"];
  private readonly setDaemonPassword: DaemonSessionOptions["setDaemonPassword"];
  private readonly logger: pino.Logger;
  private readonly getPermissions: () => readonly DaemonPermission[];
  private readonly selfUpdate: DaemonSelfUpdateSessionController;
  private readonly hubRelationships: HubRelationshipManagement | null;
  private readonly hubLocalInstaller: HubLocalInstaller;
  private readonly reloadConfig: () => Promise<DaemonConfigReloadResult>;

  constructor(options: DaemonSessionOptions) {
    this.host = options.host;
    this.clientId = options.clientId;
    this.paseoHome = options.paseoHome;
    this.serverId = options.serverId;
    this.daemonVersion = options.daemonVersion;
    this.daemonRuntimeConfig = options.daemonRuntimeConfig;
    this.listAgents = options.listAgents;
    this.listProjects = options.listProjects;
    this.countWorkspaces = options.countWorkspaces;
    this.listActiveWorkspaces = options.listActiveWorkspaces;
    this.listProviderAvailability = options.listProviderAvailability;
    this.getTerminalsUnavailable = options.getTerminalsUnavailable ?? (() => null);
    this.getWebSocketRuntimeMetrics = options.getWebSocketRuntimeMetrics ?? (() => null);
    this.getObservationMetrics = options.getObservationMetrics;
    this.listConnectedClients = options.listConnectedClients;
    this.observeConnectedClients = options.observeConnectedClients;
    this.getPasswordStatus = options.getPasswordStatus;
    this.setDaemonPassword = options.setDaemonPassword;
    this.logger = options.logger;
    this.getPermissions = options.getPermissions;
    this.hubRelationships = options.hubRelationships ?? null;
    this.hubLocalInstaller =
      options.hubLocalInstaller ??
      daemonHubLocalInstaller(options.paseoHome, this.daemonRuntimeConfig?.hubPublicOrigin);
    this.reloadConfig = options.reloadConfig;
    this.selfUpdate = new DaemonSelfUpdateSessionController({
      clientId: this.clientId,
      daemonVersion: this.daemonVersion ?? null,
      desktopManaged: this.daemonRuntimeConfig?.desktopManaged === true,
      emit: (msg) => this.host.emit(msg),
      emitLifecycleIntent: (intent) => this.host.emitLifecycleIntent(intent),
      sessionLogger: this.logger,
    });
  }

  async handleHubRelationshipRequest(
    msg: Extract<
      SessionInboundMessage,
      {
        type:
          | "hub.management.daemon.connect.request"
          | "hub.management.daemon.get_status.request"
          | "hub.management.daemon.disconnect.request"
          | "hub.management.daemon.permissions.update.request";
      }
    >,
  ): Promise<void> {
    try {
      if (!this.hubRelationships) throw new Error("Hub relationship management is unavailable");
      if (msg.type === "hub.management.daemon.connect.request") {
        const status = await this.hubRelationships.connect({
          hubUrl: msg.hubUrl,
          token: msg.token,
          permissions: msg.permissions,
          callerPermissions: this.getPermissions,
        });
        this.host.emit({
          type: "hub.management.daemon.connect.response",
          payload: { requestId: msg.requestId, status },
        });
        return;
      }
      if (msg.type === "hub.management.daemon.permissions.update.request") {
        const status = await this.hubRelationships.updatePermissions({
          grant: msg.grant,
          revoke: msg.revoke,
          callerPermissions: this.getPermissions,
        });
        this.host.emit({
          type: "hub.management.daemon.permissions.update.response",
          payload: { requestId: msg.requestId, status },
        });
        return;
      }
      if (msg.type === "hub.management.daemon.disconnect.request") {
        const result = await this.hubRelationships.disconnect({ force: msg.force ?? false });
        this.host.emit({
          type: "hub.management.daemon.disconnect.response",
          payload: { requestId: msg.requestId, ...result },
        });
        return;
      }
      this.host.emit({
        type: "hub.management.daemon.get_status.response",
        payload: { requestId: msg.requestId, status: this.hubRelationships.status() },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to handle Hub relationship request");
      this.host.emit({
        type: "rpc_error",
        payload: {
          requestId: msg.requestId,
          requestType: msg.type,
          error: error instanceof Error ? error.message : String(error),
          code: error instanceof PermissionCeilingError ? "access_denied" : "handler_error",
        },
      });
    }
  }

  async handleLocalHubRequest(
    msg: Extract<
      SessionInboundMessage,
      { type: "hub.local.status.request" | "hub.local.install.request" }
    >,
  ): Promise<void> {
    try {
      if (msg.type === "hub.local.status.request") {
        const status = await this.hubLocalInstaller.status();
        this.host.emit({
          type: "hub.local.status.response",
          payload: { requestId: msg.requestId, status },
        });
        return;
      }
      const status = await this.hubLocalInstaller.install((progress) => {
        this.host.emit({
          type: "hub.local.install.progress",
          payload: { requestId: msg.requestId, ...progress },
        });
      });
      this.host.emit({
        type: "hub.local.install.response",
        payload: { requestId: msg.requestId, success: true, origin: status.origin, error: null },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to handle local Hub request");
      if (msg.type === "hub.local.install.request") {
        this.host.emit({
          type: "hub.local.install.response",
          payload: {
            requestId: msg.requestId,
            success: false,
            origin: null,
            error: error instanceof Error ? error.message : String(error),
          },
        });
        return;
      }
      this.host.emit({
        type: "rpc_error",
        payload: {
          requestId: msg.requestId,
          requestType: msg.type,
          error: error instanceof Error ? error.message : String(error),
          code: "handler_error",
        },
      });
    }
  }

  async handleSetTailscaleRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.tailscale.set.request" }>,
    localEndpoint?: string,
  ): Promise<void> {
    const setEnabled = this.daemonRuntimeConfig?.setTailscaleEnabled;
    if (!setEnabled) throw new Error("Tailscale is unavailable");
    const result = await setEnabled(msg.enabled, localEndpoint, msg.confirmed === true);
    this.host.emit({
      type: "daemon.tailscale.set.response",
      payload: { requestId: msg.requestId, ...result },
    });
  }

  async handleSetRelayRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.relay.set.request" }>,
    caller: RelayCaller,
  ): Promise<void> {
    const { type, requestId, ...change } = msg;
    try {
      const relay = this.daemonRuntimeConfig?.relay;
      if (!relay) throw new Error("Relay controls are unavailable");
      const result = await relay.set(change, caller);
      this.host.emit({ type: "daemon.relay.set.response", payload: { requestId, ...result } });
    } catch (error) {
      const code = error instanceof RelaySettingsError ? error.code : "handler_error";
      if (code === "handler_error") this.logger.error({ err: error }, "Failed to change relay");
      this.host.emit({
        type: "rpc_error",
        payload: {
          requestId,
          requestType: type,
          error: error instanceof Error ? error.message : String(error),
          code,
        },
      });
    }
  }

  async handleListClientsRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.clients.list.request" }>,
    delivery: SessionDelivery,
  ): Promise<void> {
    const readSnapshot = (): DaemonClientsSnapshot =>
      this.listConnectedClients?.({ includeInternal: msg.includeInternal === true }) ?? {
        sessions: [],
      };
    if (!msg.observe || !this.observeConnectedClients) {
      const snapshot = readSnapshot();
      this.host.emit({
        type: "daemon.clients.list.response",
        payload: {
          requestId: msg.requestId,
          sessions: snapshot.sessions,
        },
      });
      return;
    }
    let stop = () => {};
    const owner = delivery.begin("daemon-clients", undefined, () => stop());
    try {
      stop = this.observeConnectedClients(() => {
        const snapshot = readSnapshot();
        owner.emit({
          type: "daemon.clients.changed",
          payload: {
            subscriptionId: owner.id,
            sessions: snapshot.sessions,
          },
        });
      });
      const snapshot = readSnapshot();
      this.host.emit({
        type: "daemon.clients.list.response",
        payload: {
          requestId: msg.requestId,
          subscriptionId: owner.id,
          sessions: snapshot.sessions,
        },
      });
    } catch (error) {
      await owner.release();
      throw error;
    }
  }

  async handleGetStatusRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.get_status.request" }>,
    caller: RelayCaller & { localEndpoint?: string } = { usesRelay: false },
  ): Promise<void> {
    // Read outside the degraded-status fallback below: a status that cannot say whether
    // terminal cleanup finished must fail the request, not report that nothing is left.
    const terminalCleanupUnconfirmed = (await readUnconfirmedTerminalCleanup(this.paseoHome)).map(
      ({ pid, role, reason, detail }) => ({ pid, role, reason, detail }),
    );
    const terminalsUnavailable = this.getTerminalsUnavailable();
    const listenStatus = await this.daemonRuntimeConfig?.getListenStatus?.(caller.localEndpoint);
    const passwordStatus = this.getPasswordStatus?.();
    const passwordFields = passwordStatus
      ? {
          passwordConfigured: passwordStatus.configured,
          passwordManagedByEnv: passwordStatus.managedByEnv,
        }
      : {};
    const known = {
      requestId: msg.requestId,
      serverId: this.serverId ?? "",
      version: this.daemonVersion ?? null,
      pid: process.pid,
      nodePath: process.execPath,
      terminalCleanupUnconfirmed,
      ...listenStatus,
      ...passwordFields,
      ...(terminalsUnavailable ? { terminalsUnavailable } : {}),
    };
    try {
      const pidInfo = await getPidLockInfo(this.paseoHome);
      const availability =
        msg.includeProviders === false
          ? []
          : await this.listProviderAvailability(
              msg.forceRefresh ? { forceRefresh: true } : undefined,
            );
      const providers = availability.map((p) => ({
        provider: p.provider,
        available: p.available,
        error: p.error ?? null,
      }));
      this.host.emit({
        type: "daemon.get_status.response",
        payload: {
          startedAt: pidInfo?.startedAt ?? null,
          listen: this.daemonRuntimeConfig?.listen ?? null,
          relay: this.daemonRuntimeConfig?.relay?.status(caller) ?? null,
          providers,
          ...known,
        },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to handle daemon status request");
      this.host.emit({
        type: "daemon.get_status.response",
        payload: {
          startedAt: null,
          listen: null,
          relay: null,
          providers: [],
          ...known,
        },
      });
    }
  }

  async handleGetPairingOfferRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.get_pairing_offer.request" }>,
  ): Promise<void> {
    try {
      const relay = this.daemonRuntimeConfig?.relay?.settings();
      const pairing = await generateLocalPairingOffer({
        paseoHome: this.paseoHome,
        relayEnabled: relay?.enabled ?? false,
        relayEndpoint: relay?.endpoint,
        relayPublicEndpoint: relay?.publicEndpoint,
        relayUseTls: relay?.useTls,
        relayPublicUseTls: relay?.publicUseTls,
        relayRequireProtectedSecurity: relay?.requireProtectedSecurity ?? true,
        appBaseUrl: this.daemonRuntimeConfig?.appBaseUrl,
        includeQr: true,
        logger: this.logger,
      });
      this.host.emit({
        type: "daemon.get_pairing_offer.response",
        payload: {
          requestId: msg.requestId,
          url: pairing.url ?? "",
          qr: pairing.qr ?? null,
          relayEnabled: pairing.relayEnabled,
        },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to handle daemon pairing offer request");
      this.host.emit({
        type: "rpc_error",
        payload: {
          requestId: msg.requestId,
          requestType: "daemon.get_pairing_offer.request",
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  async handleConfigReloadRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.config.reload.request" }>,
  ): Promise<void> {
    try {
      this.host.emit({
        type: "daemon.config.reload.response",
        payload: { requestId: msg.requestId, ...(await this.reloadConfig()) },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to reload daemon config");
      this.host.emit({
        type: "rpc_error",
        payload: {
          requestId: msg.requestId,
          requestType: msg.type,
          error: error instanceof Error ? error.message : String(error),
          code: "handler_error",
        },
      });
    }
  }

  handleApiTokenListRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.api_token.list.request" }>,
  ): void {
    try {
      this.host.emit({
        type: "daemon.api_token.list.response",
        payload: { requestId: msg.requestId, tokens: this.requireApiTokenStore().list() },
      });
    } catch (error) {
      this.emitApiTokenError(msg.requestId, msg.type, error, "list API tokens");
    }
  }

  async handleApiTokenCreateRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.api_token.create.request" }>,
  ): Promise<void> {
    try {
      const created = await this.requireApiTokenStore().create(msg.name);
      this.host.emit({
        type: "daemon.api_token.create.response",
        payload: { requestId: msg.requestId, token: created.token, secret: created.secret },
      });
    } catch (error) {
      this.emitApiTokenError(msg.requestId, msg.type, error, "create API token");
    }
  }

  handleApiTokenRenameRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.api_token.rename.request" }>,
  ): void {
    try {
      const token = this.requireApiTokenStore().rename(msg.id, msg.name);
      if (!token) {
        this.emitApiTokenError(
          msg.requestId,
          msg.type,
          new Error("API token not found"),
          "rename API token",
        );
        return;
      }
      this.host.emit({
        type: "daemon.api_token.rename.response",
        payload: { requestId: msg.requestId, token },
      });
    } catch (error) {
      this.emitApiTokenError(msg.requestId, msg.type, error, "rename API token");
    }
  }

  async handleApiTokenRotateRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.api_token.rotate.request" }>,
  ): Promise<void> {
    try {
      const rotated = await this.requireApiTokenStore().rotate(msg.id);
      if (!rotated) {
        this.emitApiTokenError(
          msg.requestId,
          msg.type,
          new Error("API token not found"),
          "rotate API token",
        );
        return;
      }
      this.host.emit({
        type: "daemon.api_token.rotate.response",
        payload: { requestId: msg.requestId, token: rotated.token, secret: rotated.secret },
      });
    } catch (error) {
      this.emitApiTokenError(msg.requestId, msg.type, error, "rotate API token");
    }
  }

  handleApiTokenRevokeRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.api_token.revoke.request" }>,
  ): void {
    try {
      const revoked = this.requireApiTokenStore().revoke(msg.id);
      this.host.emit({
        type: "daemon.api_token.revoke.response",
        payload: { requestId: msg.requestId, revoked },
      });
    } catch (error) {
      this.emitApiTokenError(msg.requestId, msg.type, error, "revoke API token");
    }
  }

  private requireApiTokenStore(): ApiTokenStore {
    const store = this.daemonRuntimeConfig?.apiTokens;
    if (!store) throw new Error("Daemon API token store is unavailable");
    return store;
  }

  private emitApiTokenError(
    requestId: string,
    requestType: SessionInboundMessage["type"],
    error: unknown,
    operation: string,
  ): void {
    this.logger.error({ err: error }, `Failed to ${operation}`);
    this.host.emit({
      type: "rpc_error",
      payload: {
        requestId,
        requestType,
        error: error instanceof Error ? error.message : String(error),
        code: "handler_error",
      },
    });
  }

  async handleSetPasswordRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.auth.password.set.request" }>,
  ): Promise<void> {
    try {
      if (!this.setDaemonPassword) {
        throw new Error("Daemon password management is unavailable");
      }
      const result = await this.setDaemonPassword({
        password: msg.password,
        currentPassword: msg.currentPassword,
      });
      this.host.emit({
        type: "daemon.auth.password.set.response",
        payload: {
          requestId: msg.requestId,
          passwordConfigured: result.passwordConfigured,
          disconnectedSessionCount: result.disconnectedSessionCount,
          enrolledCredentialId: result.enrolledCredentialId,
        },
      });
    } catch (error) {
      if (error instanceof DaemonPasswordError) {
        this.host.emit({
          type: "rpc_error",
          payload: {
            requestId: msg.requestId,
            requestType: msg.type,
            error: error.message,
            code: error.code,
          },
        });
        return;
      }
      // Never log msg or password fields on failure.
      this.logger.error(
        { errorName: error instanceof Error ? error.name : "Error" },
        "Failed to update daemon password",
      );
      this.host.emit({
        type: "rpc_error",
        payload: {
          requestId: msg.requestId,
          requestType: msg.type,
          error: error instanceof Error ? error.message : String(error),
          code: "handler_error",
        },
      });
    }
  }

  async handleDiagnosticsRequest(
    msg: Extract<SessionInboundMessage, { type: "diagnostics.request" }>,
  ): Promise<void> {
    try {
      const diagnostic = await collectDaemonDiagnostics({
        paseoHome: this.paseoHome,
        serverId: this.serverId,
        daemonVersion: this.daemonVersion,
        daemonRuntimeConfig: this.daemonRuntimeConfig,
        listAgents: this.listAgents,
        listProjects: this.listProjects,
        countWorkspaces: this.countWorkspaces,
        listActiveWorkspaces: this.listActiveWorkspaces,
        listProviderAvailability: this.listProviderAvailability,
        getWebSocketRuntimeMetrics: this.getWebSocketRuntimeMetrics,
        getObservationMetrics: this.getObservationMetrics,
        logger: this.logger,
      });
      this.host.emit({
        type: "diagnostics.response",
        payload: {
          requestId: msg.requestId,
          diagnostic,
        },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to handle diagnostics request");
      this.host.emit({
        type: "diagnostics.response",
        payload: {
          requestId: msg.requestId,
          diagnostic: `Paseo diagnostics\n  Error: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      });
    }
  }

  async handleUpdateRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.update.request" }>,
  ): Promise<void> {
    await this.selfUpdate.dispatch(msg);
  }
}
