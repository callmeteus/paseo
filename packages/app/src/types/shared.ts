import type { AgentPermissionRequest } from "@getpaseo/protocol/agent-types";

/**
 * Pending permission structure
 * Uses actual ACP types instead of any
 */
export interface PendingPermission {
  key: string;
  agentId: string;
  request: AgentPermissionRequest;
  /** The MCP call that opened this card has already ended. */
  expired?: boolean;
}

// Agent info interface is provided by SessionContext's Agent type
