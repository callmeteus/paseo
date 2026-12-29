import type { ProviderPaseoToolsPolicy } from "@getpaseo/protocol/provider-config";
import type { BuiltInToolGroup } from "@getpaseo/protocol/tool-groups";

import type { ResolvedDaemonToolsConfig } from "../tools-config.js";
import {
  BUILTIN_TOOL_METADATA,
  isBuiltInToolGroup,
  isToolAllowedInScope,
  type BuiltInToolName,
} from "./tools/tool-metadata.js";

interface ProviderPaseoToolSettings {
  paseoTools?: ProviderPaseoToolsPolicy;
}

export function resolvePaseoToolPolicy(
  providerId: string,
  providerSettings: Readonly<Record<string, ProviderPaseoToolSettings>> | undefined,
): ProviderPaseoToolsPolicy | undefined {
  return providerSettings?.[providerId]?.paseoTools;
}

export function isPaseoToolEnabled(
  policy: ProviderPaseoToolsPolicy | undefined,
  toolName: string,
): boolean {
  if (toolName === "speak") {
    return true;
  }
  // Hub automations, the Slack reads they need, the plan tools, and ask_user
  // stay callable when the rest of the catalog is off. Cursor ACP never lists
  // its native AskQuestion tool, so confirmation has to come from Paseo.
  // Plan mode tells the model to write the sidebar plan with plan_create_update
  // and to start executing it with plan_build. A provider can still hide one
  // with disabledTools.
  if (
    toolName === "list_automations" ||
    toolName === "save_automation" ||
    toolName === "list_slack_channels" ||
    toolName === "read_slack_messages" ||
    toolName === "plan_create_update" ||
    toolName === "plan_build" ||
    toolName === "ask_user"
  ) {
    return !policy?.disabledTools?.includes(toolName);
  }
  if (!isPaseoToolPolicyEnabled(policy)) {
    return false;
  }
  return !policy?.disabledTools?.includes(toolName);
}

export function isPaseoToolPolicyEnabled(policy: ProviderPaseoToolsPolicy | undefined): boolean {
  return policy?.enabled !== false;
}

/**
 * Whether a catalog carries a built-in tool. Tool registration and the default system prompt both
 * ask here, so the prompt cannot name a tool group the catalog left out.
 */
export function offersBuiltinTool(
  name: BuiltInToolName,
  catalog: {
    scope: "agent" | "top-level";
    toolsConfig: ResolvedDaemonToolsConfig;
    policy: ProviderPaseoToolsPolicy | undefined;
  },
): boolean {
  const { scope, toolsConfig, policy } = catalog;
  const metadata = BUILTIN_TOOL_METADATA[name];
  if (!isToolAllowedInScope(metadata.scope, scope)) return false;
  // Voice mode delivers `speak` on its own, whether or not agent tools are enabled.
  if (scope === "agent" && !toolsConfig.enabled && metadata.group !== "voice") return false;
  if (isBuiltInToolGroup(metadata.group) && !toolsConfig.groups[metadata.group]) return false;
  return isPaseoToolEnabled(policy, name);
}

/** Whether an agent's catalog carries at least one of the group's tools. */
export function offersAnyAgentToolInGroup(
  group: BuiltInToolGroup,
  catalog: {
    toolsConfig: ResolvedDaemonToolsConfig;
    policy: ProviderPaseoToolsPolicy | undefined;
  },
): boolean {
  return (Object.keys(BUILTIN_TOOL_METADATA) as BuiltInToolName[]).some(
    (name) =>
      BUILTIN_TOOL_METADATA[name].group === group &&
      offersBuiltinTool(name, { scope: "agent", ...catalog }),
  );
}
