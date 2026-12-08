import type { AgentPromptInput } from "../../../agent-sdk-types.js";

/**
 * How long a turn waits for the first model token, and how many times a silent
 * wait is submitted again.
 *
 * The daemon owns this retry. The final `turn_failed` sets `retryOwned`, so a
 * hub that understands the failure does not submit the same prompt again.
 * A daemon that omits `retryOwned` has not retried; that hub may try once.
 *
 * Defaults, overridable per process and then by `TurnOptions.firstResponse`:
 * - text: 45s (`PASEO_FIRST_RESPONSE_TIMEOUT_MS`)
 * - an image or an attachment: 120s (`PASEO_FIRST_RESPONSE_MEDIA_TIMEOUT_MS`)
 * - attempts: 3 (`PASEO_FIRST_RESPONSE_ATTEMPTS`)
 * - pause before the next attempt: 1s, then 2s, then 4s
 *   (`PASEO_FIRST_RESPONSE_RETRY_BASE_MS` times 2 to the power of the failures so far minus one)
 *
 * A missing or non-positive env value keeps the default. The value is read when
 * the turn starts, not when this module loads.
 */

export const DEFAULT_FIRST_RESPONSE_TIMEOUT_MS = 45_000;
export const DEFAULT_FIRST_RESPONSE_MEDIA_TIMEOUT_MS = 120_000;
export const DEFAULT_FIRST_RESPONSE_ATTEMPTS = 3;
export const DEFAULT_FIRST_RESPONSE_RETRY_BASE_MS = 1_000;

/** Text default. Kept for callers that only need the historical 45s deadline. */
export const FIRST_RESPONSE_TIMEOUT_MS = DEFAULT_FIRST_RESPONSE_TIMEOUT_MS;

export interface FirstResponseOverride {
  timeoutMs?: number;
  mediaTimeoutMs?: number;
  maxAttempts?: number;
  retryBaseMs?: number;
}

export interface FirstResponsePolicy {
  timeoutMs: number;
  maxAttempts: number;
  retryBaseMs: number;
}

/**
 * An image or an attachment. A string, or a content block that is only the
 * message text, is not media. A text attachment still carries `mimeType`.
 */
export function promptHasMedia(prompt: AgentPromptInput): boolean {
  if (typeof prompt === "string") return false;
  return prompt.some((part) => part.type !== "text" || "mimeType" in part);
}

function positiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) return fallback;
  return value;
}

export function resolveFirstResponsePolicy(
  prompt: AgentPromptInput,
  override?: FirstResponseOverride,
): FirstResponsePolicy {
  const media = promptHasMedia(prompt);
  const textTimeout = positiveInt(
    process.env.PASEO_FIRST_RESPONSE_TIMEOUT_MS,
    DEFAULT_FIRST_RESPONSE_TIMEOUT_MS,
  );
  const mediaTimeout = positiveInt(
    process.env.PASEO_FIRST_RESPONSE_MEDIA_TIMEOUT_MS,
    DEFAULT_FIRST_RESPONSE_MEDIA_TIMEOUT_MS,
  );
  const timeoutMs = media
    ? (override?.mediaTimeoutMs ?? override?.timeoutMs ?? mediaTimeout)
    : (override?.timeoutMs ?? textTimeout);
  return {
    timeoutMs,
    maxAttempts:
      override?.maxAttempts ??
      positiveInt(process.env.PASEO_FIRST_RESPONSE_ATTEMPTS, DEFAULT_FIRST_RESPONSE_ATTEMPTS),
    retryBaseMs:
      override?.retryBaseMs ??
      positiveInt(
        process.env.PASEO_FIRST_RESPONSE_RETRY_BASE_MS,
        DEFAULT_FIRST_RESPONSE_RETRY_BASE_MS,
      ),
  };
}

/** Pause before attempt `nextAttempt` (2 for the first retry). */
export function firstResponseRetryDelayMs(
  policy: FirstResponsePolicy,
  nextAttempt: number,
): number {
  return policy.retryBaseMs * 2 ** (nextAttempt - 2);
}
