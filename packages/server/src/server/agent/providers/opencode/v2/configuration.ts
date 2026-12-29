import type { SessionInfo, PermissionRuleset } from "@opencode/client";
import type { V2Api } from "./api.js";

import type {
  AgentLaunchContext,
  AgentOptionControl,
  AgentSessionConfig,
} from "../../../agent-sdk-types.js";

import { openCodeDeniedPermissions } from "../../../denied-tools.js";
import { OpenCodeProviderOptionsSchema, buildOpenCodePermissionRules } from "../options.js";

import { preapprovedMcpTools } from "../../../tool-policy.js";
import { modelRef } from "./mapping.js";
import { openCodeMcpToolName } from "./session-mcp.js";

export const controls: AgentOptionControl[] = [
  { type: "toggle", key: "auto_accept", label: "Auto-accept", desktopTrigger: "label" },
];
export function permissionRules(config: AgentSessionConfig): PermissionRuleset {
  const rules =
    buildOpenCodePermissionRules(
      OpenCodeProviderOptionsSchema.parse(config.providerOptions ?? {}),
      undefined,
    ) ?? [];
  const denied = openCodeDeniedPermissions({
    deniedTools: config.deniedTools ?? [],
    mcpServers: Object.keys(config.mcpServers ?? {}),
    sanitize: true,
  });
  const deniedNames = new Set(denied.map((rule) => rule.permission));
  const authored: PermissionRuleset = rules
    .map((rule) => ({
      action: nativePermissionAction(rule.permission),
      resource: rule.pattern,
      effect: rule.action,
    }))
    .filter((rule) => !deniedNames.has(rule.action));
  // V2 names MCP tools differently from V1, so the grants are built here. The last match wins.
  const grants: PermissionRuleset = preapprovedMcpTools(config.toolPolicy)
    .map((grant) => ({
      action: openCodeMcpToolName(grant.server, grant.tool),
      resource: "*",
      effect: "allow" as const,
    }))
    .filter((grant) => !deniedNames.has(grant.action));
  // Cancelling an open question ends the turn, so when nobody can answer, it cannot ask.
  const noQuestions: PermissionRuleset =
    config.toolPolicy?.unmatched === "deny"
      ? [{ action: "question", resource: "*", effect: "deny" }]
      : [];
  return [
    ...authored,
    ...grants,
    ...noQuestions,
    ...denied.map((rule) => ({
      action: rule.permission,
      resource: "*",
      effect: "deny" as const,
    })),
  ];
}
function nativePermissionAction(action: string): string {
  if (action === "bash") return "shell";
  if (action === "task") return "subagent";
  return action;
}
async function resolveAuthoritativeModelOverride(
  client: V2Api,
  info: SessionInfo,
  overrides: Partial<AgentSessionConfig> | undefined,
  currentId: string | undefined,
): Promise<{ id: string; variant: string | undefined } | null> {
  let id = overrides?.model;
  if (!id && info.model) {
    const defaultModel = (
      await client.model.default({ location: { directory: info.location.directory } })
    ).data;
    id = defaultModel ? `${defaultModel.providerID}/${defaultModel.id}` : currentId;
  }
  if (!id) {
    return null;
  }
  const variant =
    overrides?.thinkingOptionId && overrides.thinkingOptionId !== "default"
      ? overrides.thinkingOptionId
      : undefined;
  return id === currentId && variant === info.model?.variant ? null : { id, variant };
}

function resolvePartialModelOverride(
  info: SessionInfo,
  overrides: Partial<AgentSessionConfig> | undefined,
  currentId: string | undefined,
): { id: string; variant: string | undefined } | null {
  if (!overrides?.model && overrides?.thinkingOptionId === undefined) {
    return null;
  }
  const id = overrides.model ?? currentId;
  if (!id) throw new Error("Select an OpenCode model before changing its variant");
  const variant =
    overrides.thinkingOptionId === undefined ? info.model?.variant : overrides.thinkingOptionId;
  return { id, variant };
}

export async function applyResumeOverrides(
  client: V2Api,
  info: SessionInfo,
  overrides?: Partial<AgentSessionConfig>,
  options?: { authoritativeConfig?: boolean },
) {
  const authoritativeConfig = options?.authoritativeConfig === true;
  const targetAgent = authoritativeConfig ? (overrides?.modeId ?? "build") : overrides?.modeId;
  if (targetAgent && targetAgent !== info.agent) {
    await client.session.switchAgent({
      sessionID: info.id,
      agent: targetAgent,
    });
    info.agent = targetAgent;
  }
  const currentId = info.model ? `${info.model.providerID}/${info.model.id}` : undefined;
  const target = authoritativeConfig
    ? await resolveAuthoritativeModelOverride(client, info, overrides, currentId)
    : resolvePartialModelOverride(info, overrides, currentId);
  if (!target) {
    return;
  }
  const model = modelRef(target.id, target.variant);
  await client.session.switchModel({ sessionID: info.id, model });
  info.model = model;
}

// Agent identity env is applied per session through `session.environment`, so
// it must not force a dedicated server. Custom MCP is location-scoped, and any
// other env key belongs to the process, so both need isolation. Mirrors the v1
// adapter's `requiresDedicatedOpenCodeServer`.
const V2_SESSION_ENV_KEYS = new Set(["PASEO_AGENT_ID", "PASEO_AGENT_CWD", "PASEO_WORKSPACE_ID"]);

export function requiresDedicatedV2Server(
  config: AgentSessionConfig,
  launch?: AgentLaunchContext,
): boolean {
  if (Object.keys(config.mcpServers ?? {}).length > 0) return true;
  return Object.keys(launch?.env ?? {}).some((key) => !V2_SESSION_ENV_KEYS.has(key));
}

/** A history reader runs nothing, so it never needs the chat's own server or environment. */
export function acquireOptions(
  config: AgentSessionConfig,
  launch: AgentLaunchContext | undefined,
  historyOnly: boolean,
) {
  if (historyOnly) return { readOnly: true };
  if (launch?.wrap) return { dedicated: { wrap: launch.wrap, env: launch.env } };
  return requiresDedicatedV2Server(config, launch) ? { dedicated: { env: launch?.env } } : {};
}
