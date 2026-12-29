import type { AgentOptionControl, AgentOptionToggleControl } from "../../agent-sdk-types.js";
import type { ClaudeModelCapabilities } from "./models.js";

const CLAUDE_AUTO_ACCEPT_CONTROL: AgentOptionToggleControl = {
  type: "toggle",
  key: "auto_accept",
  label: "Auto Accept",
  description: "Automatically approves Claude Code tool permission prompts.",
  tooltip: "Auto accept permission prompts",
  icon: "shield-check",
  desktopTrigger: "label",
};

export const CLAUDE_FAST_MODE_CONTROL: AgentOptionToggleControl = {
  type: "toggle",
  key: "fast_mode",
  label: "Fast",
  description: "Lower latency responses at higher token cost",
  tooltip: "Toggle fast mode",
  icon: "zap",
};

const CLAUDE_ULTRACODE_CONTROL: AgentOptionToggleControl = {
  type: "toggle",
  key: "ultracode",
  label: "Ultracode",
  description: "Let Claude plan workflows for substantive tasks",
  icon: "Workflow",
};

export function buildClaudeControls(
  capabilities: Pick<ClaudeModelCapabilities, "supportsFastMode" | "supportsUltracode">,
  independentUltracode: boolean,
): AgentOptionControl[] {
  return [
    { ...CLAUDE_AUTO_ACCEPT_CONTROL },
    ...(capabilities.supportsFastMode ? [{ ...CLAUDE_FAST_MODE_CONTROL }] : []),
    ...(independentUltracode && capabilities.supportsUltracode
      ? [{ ...CLAUDE_ULTRACODE_CONTROL }]
      : []),
  ];
}
