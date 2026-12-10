import { useSyncExternalStore } from "react";
import type { ModelRouter } from "@getpaseo/protocol/model-router";

/**
 * A target the user picked in an existing chat but has not committed yet.
 *
 * Picking a model or a router never mutates the running chat: a model switch on
 * a different provider ports the conversation (archives the source agent), and a
 * router switch may port it too. Applying the pick on selection would replace
 * the conversation under the user's cursor, so the switch is committed by the
 * next composer send instead.
 */
export interface StagedModelTarget {
  kind: "model";
  targetServerId: string;
  provider: string;
  modelId: string;
  /** Detach the chat from its router when this target commits. */
  clearRouter: boolean;
  /** Explicit router binding for the ported chat. Takes precedence over clearRouter. */
  routerId?: string | null;
}

export interface StagedRouterTarget {
  kind: "router";
  targetServerId: string;
  routerId: string;
}

export type PendingProviderSwitch = StagedModelTarget | StagedRouterTarget;

const pendingByAgent = new Map<string, PendingProviderSwitch>();
const listeners = new Set<() => void>();

function agentKey(serverId: string, agentId: string): string {
  return `${serverId}:${agentId}`;
}

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function stageProviderSwitch(
  serverId: string,
  agentId: string,
  next: PendingProviderSwitch,
): void {
  pendingByAgent.set(agentKey(serverId, agentId), next);
  emit();
}

export function clearProviderSwitch(serverId: string, agentId: string): void {
  if (pendingByAgent.delete(agentKey(serverId, agentId))) {
    emit();
  }
}

export function getProviderSwitch(serverId: string, agentId: string): PendingProviderSwitch | null {
  return pendingByAgent.get(agentKey(serverId, agentId)) ?? null;
}

/** Reads the staged switch and clears it in one step, so a send applies it once. */
export function takeProviderSwitch(
  serverId: string,
  agentId: string,
): PendingProviderSwitch | null {
  const pending = getProviderSwitch(serverId, agentId);
  if (pending) {
    clearProviderSwitch(serverId, agentId);
  }
  return pending;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePendingProviderSwitch(
  serverId: string,
  agentId: string,
): PendingProviderSwitch | null {
  return useSyncExternalStore(
    subscribe,
    () => pendingByAgent.get(agentKey(serverId, agentId)) ?? null,
    () => null,
  );
}

/** Underlying provider of an OpenCode model id (`providerID/model`), or null when unprefixed. */
export function underlyingModelProvider(modelId: string | null | undefined): string | null {
  if (!modelId) return null;
  const slash = modelId.indexOf("/");
  return slash > 0 ? modelId.slice(0, slash) : null;
}

/**
 * True when an OpenCode model switch crosses underlying providers. OpenCode
 * replays the session history through the new provider's protocol, and
 * reasoning parts recorded under the old protocol carry provider-specific
 * `reasoning_details`/`provider_metadata` the new protocol cannot preserve,
 * so the next prompt fails. A port (new agent, curated history) avoids it.
 */
export function opencodeModelSwitchCrossesProvider(
  currentModelId: string | null | undefined,
  nextModelId: string | null | undefined,
): boolean {
  const current = underlyingModelProvider(currentModelId);
  const next = underlyingModelProvider(nextModelId);
  return current !== null && next !== null && current !== next;
}

/** True when committing the pick needs a port rather than a plain model change. */
export function requiresProviderPort(input: {
  currentProvider: string | null | undefined;
  currentServerId: string;
  nextProvider: string;
  nextServerId?: string | null;
  currentModelId?: string | null;
  nextModelId?: string | null;
}): boolean {
  const nextHost = (input.nextServerId ?? "").trim() || input.currentServerId;
  if (input.nextProvider !== input.currentProvider || nextHost !== input.currentServerId) {
    return true;
  }
  return (
    input.currentProvider === "opencode" &&
    input.nextProvider === "opencode" &&
    opencodeModelSwitchCrossesProvider(input.currentModelId, input.nextModelId)
  );
}

/**
 * Retargets a staged model pick at another model. Returns false when nothing is
 * staged or a router is staged, so the caller stages a fresh model target.
 */
export function updateStagedProviderModel(
  serverId: string,
  agentId: string,
  modelId: string,
): boolean {
  const pending = getProviderSwitch(serverId, agentId);
  if (!pending || pending.kind !== "model") {
    return false;
  }
  stageProviderSwitch(serverId, agentId, { ...pending, modelId });
  return true;
}

/** Router the chat is bound to, staged pick first, then the agent's binding. */
export function resolveDisplayRouterId(
  pending: PendingProviderSwitch | null,
  boundRouterId: string | null | undefined,
): string | null {
  if (pending?.kind === "router") {
    return pending.routerId;
  }
  if (pending?.kind === "model") {
    if (pending.routerId !== undefined) return pending.routerId;
    if (pending.clearRouter) return null;
  }
  return boundRouterId ?? null;
}

/**
 * The provider+model a staged router pick will land on, or null when it does
 * not change the running model. A fallback router ports the chat to its first
 * target; a distribution router only binds it, so there is nothing to show.
 */
export function resolveStagedRouterTarget(
  pending: PendingProviderSwitch | null,
  routers: readonly ModelRouter[] | undefined,
): { provider: string; model: string | null } | null {
  if (pending?.kind !== "router") {
    return null;
  }
  const router = routers?.find((entry) => entry.id === pending.routerId);
  if (!router || router.mode !== "fallback") {
    return null;
  }
  const first = router.targets[0];
  if (!first) {
    return null;
  }
  return { provider: first.provider, model: first.model ?? null };
}

/** Provider shown in the picker: the staged target, or the running agent's. */
export function resolveDisplayProvider(
  pending: PendingProviderSwitch | null,
  currentProvider: string,
  stagedRouterTarget: { provider: string } | null | undefined = undefined,
): string {
  if (pending?.kind === "model") {
    return pending.provider;
  }
  if (pending?.kind === "router" && stagedRouterTarget) {
    return stagedRouterTarget.provider;
  }
  return currentProvider;
}

/** Model shown in the picker: the staged target, or the active model. */
export function resolveDisplayModelId(
  pending: PendingProviderSwitch | null,
  activeModelId: string | null | undefined,
  stagedRouterTarget: { model: string | null } | null | undefined = undefined,
): string | undefined {
  if (pending?.kind === "model" && pending.modelId) {
    return pending.modelId;
  }
  if (pending?.kind === "router" && stagedRouterTarget?.model) {
    return stagedRouterTarget.model;
  }
  return activeModelId ?? undefined;
}

export type ProviderSwitchRejection =
  | "agentControls.provider.portingUnsupported"
  | "agentControls.provider.crossHostUnsupported"
  | "agentControls.provider.targetHostDisconnected";

/** What picking a provider should do: stay on this host, or move to another one. */
export type ProviderSwitchPlan =
  | { kind: "host"; targetHost: string }
  | { kind: "reject"; messageKey: ProviderSwitchRejection };

export function planProviderSwitch(input: {
  currentProvider: string | null | undefined;
  currentServerId: string;
  nextProvider: string;
  nextServerId?: string | null;
  currentModelId?: string | null;
  nextModelId?: string | null;
  supportsProviderSwap: boolean;
  targetSupportsSnapshotTransfer: boolean;
  targetClientConnected: boolean;
}): ProviderSwitchPlan {
  const targetHost = (input.nextServerId ?? "").trim() || input.currentServerId;
  if (targetHost === input.currentServerId) {
    if (
      requiresProviderPort({
        currentProvider: input.currentProvider,
        currentServerId: input.currentServerId,
        nextProvider: input.nextProvider,
        currentModelId: input.currentModelId,
        nextModelId: input.nextModelId,
      }) &&
      !input.supportsProviderSwap
    ) {
      return { kind: "reject", messageKey: "agentControls.provider.portingUnsupported" };
    }
    return { kind: "host", targetHost };
  }
  if (!input.targetSupportsSnapshotTransfer) {
    return { kind: "reject", messageKey: "agentControls.provider.crossHostUnsupported" };
  }
  if (!input.targetClientConnected) {
    return { kind: "reject", messageKey: "agentControls.provider.targetHostDisconnected" };
  }
  return { kind: "host", targetHost };
}
