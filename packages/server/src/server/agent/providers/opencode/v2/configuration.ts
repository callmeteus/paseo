import type { SessionInfo, PermissionRuleset } from "@opencode/client";
import type { V2Api } from "./api.js";

import type {
  AgentLaunchContext,
  AgentOptionControl,
  AgentSessionConfig,
} from "../../../agent-sdk-types.js";

import { openCodeDeniedPermissions } from "../../../denied-tools.js";
import { OpenCodeProviderOptionsSchema, buildOpenCodePermissionRules } from "../options.js";

import { modelRef } from "./mapping.js";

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
  const grants: PermissionRuleset = (config.toolPolicy?.preapproved ?? [])
    .map((grant) => ({
      action: `${grant.server.replace(/[^a-zA-Z0-9_-]/g, "_")}_${grant.tool.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
      resource: "*",
      effect: "allow" as const,
    }))
    .filter((grant) => !deniedNames.has(grant.action));
  return [
    ...grants,
    ...rules
      .map((rule) => ({
        action: nativePermissionAction(rule.permission),
        resource: rule.pattern,
        effect: rule.action,
      }))
      .filter((rule) => !deniedNames.has(rule.action)),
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
export async function applyResumeOverrides(
  client: V2Api,
  info: SessionInfo,
  overrides?: Partial<AgentSessionConfig>,
) {
  if (overrides?.modeId) {
    await client.session.switchAgent({
      sessionID: info.id,
      agent: overrides.modeId,
    });
    info.agent = overrides.modeId;
  }
  if (overrides?.model || overrides?.thinkingOptionId !== undefined) {
    const model = overrides.model
      ? modelRef(overrides.model, overrides.thinkingOptionId ?? info.model?.variant)
      : info.model && { ...info.model, variant: overrides.thinkingOptionId };
    if (!model) throw new Error("Select an OpenCode model before changing its variant");
    await client.session.switchModel({ sessionID: info.id, model });
    info.model = model;
  }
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
  return requiresDedicatedV2Server(config, launch) ? { env: launch?.env, dedicated: true } : {};
}
