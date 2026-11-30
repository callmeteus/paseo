export const SESSION_HOOK_EVENTS = [
  "SessionStart",
  "SessionEnd",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PermissionRequest",
  "Stop",
  "StopFailure",
  "Notification",
  "SubagentStart",
  "SubagentStop",
] as const;

export type SessionHookEvent = (typeof SESSION_HOOK_EVENTS)[number];

export type SessionHookDelivery = "native" | "observed";

const SESSION_HOOK_EVENT_SET = new Set<string>(SESSION_HOOK_EVENTS);

export function isSessionHookEvent(value: string): value is SessionHookEvent {
  return SESSION_HOOK_EVENT_SET.has(value);
}
