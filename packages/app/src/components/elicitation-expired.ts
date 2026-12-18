/** True when the daemon says this MCP elicitation card can no longer be answered. */
export function isElicitationExpiredMessage(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    message.includes("MCP elicitation expired") ||
    message.includes("has expired") ||
    message.includes("No pending permission request with id 'elicit-")
  );
}

/** True when the daemon no longer has this ordinary permission request. */
export function isMissingPermissionMessage(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    message.includes("No pending permission request with id '") &&
    !message.includes("No pending permission request with id 'elicit-")
  );
}

/** The daemon's own error text, without the transport wrapper when one is present. */
export function permissionErrorText(error: unknown): string {
  if (error && typeof error === "object" && "userMessage" in error) {
    const userMessage = (error as { userMessage?: unknown }).userMessage;
    if (typeof userMessage === "string" && userMessage.length > 0) return userMessage;
  }
  if (error instanceof Error && error.message.length > 0) return error.message;
  return "";
}
