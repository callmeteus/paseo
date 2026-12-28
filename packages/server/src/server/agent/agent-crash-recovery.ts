import { isProviderCrashFailure } from "@getpaseo/protocol/model-router";
import {
  isBusyProviderSessionMessage,
  isClosedProviderSessionMessage,
} from "@getpaseo/protocol/provider-error";

/** Matches the app's crash retry budget so a failed daemon never outlasts the old behavior. */
export const MAX_DAEMON_CRASH_RETRIES = 5;

export type CrashRecoveryDecision = "retry" | "give-up" | "none";

/**
 * A provider that died mid-turn gets a bounded number of daemon retries. Anything
 * else keeps the current contract: the prompt is dropped back to the composer and
 * the error card stays. `fromHistory` replays an old turn and never triggers work.
 */
export function resolveCrashRecovery(input: {
  event: { error?: string | null; code?: string | null; diagnostic?: string | null };
  fromHistory: boolean;
  attempts: number;
}): CrashRecoveryDecision {
  if (input.fromHistory) return "none";
  if (!isProviderCrashFailure(input.event) && !isBusyProviderSession(input.event)) return "none";
  if (input.attempts >= MAX_DAEMON_CRASH_RETRIES) return "give-up";
  return "retry";
}

function isBusyProviderSession(event: { error?: string | null }): boolean {
  return typeof event.error === "string" && isBusyProviderSessionMessage(event.error);
}

/**
 * A closed session cannot take the retry, and a busy one rejects it until its stray prompt ends.
 * Reopening starts a new provider process, which also ends that prompt.
 */
export function crashRecoveryReopensSession(errorText: string): boolean {
  return isClosedProviderSessionMessage(errorText) || isBusyProviderSessionMessage(errorText);
}
