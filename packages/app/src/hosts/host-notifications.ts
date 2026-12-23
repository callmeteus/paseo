import type { HostNotificationMute } from "@/hosts/appearance";
import type { HostProfile } from "@/types/host-connection";

/**
 * Host notification mute, stored on the host profile like label and color.
 * `muteUntil` is a wall-clock epoch ms; `null` means muted until resumed.
 * The daemon is not involved: this only silences this device's OS notifications.
 */

/** Menu durations in milliseconds, in display order, followed by "indefinitely". */
export const HOST_MUTE_DURATIONS_MS = [
  15 * 60_000,
  60 * 60_000,
  3 * 60 * 60_000,
  8 * 60 * 60_000,
  24 * 60 * 60_000,
] as const;

export type HostMuteDuration = (typeof HOST_MUTE_DURATIONS_MS)[number] | "indefinite";

export const HOST_MUTE_DURATIONS: readonly HostMuteDuration[] = [
  ...HOST_MUTE_DURATIONS_MS,
  "indefinite",
];

export function hostMuteDurationMs(duration: HostMuteDuration): number | null {
  return duration === "indefinite" ? null : duration;
}

/**
 * The mute a duration writes, or null when it changes nothing. Re-muting with
 * the same duration refreshes the deadline; a resume of an unmuted host is a
 * no-op.
 */
export function nextHostMute(input: {
  current: HostNotificationMute | undefined;
  duration: HostMuteDuration | "resume";
  now: number;
}): HostNotificationMute | null {
  if (input.duration === "resume") {
    return isHostNotificationsMutedAt(input.current, input.now) ? { muteUntil: null } : null;
  }
  const until = hostMuteDurationMs(input.duration);
  if (until === null) {
    return isHostNotificationsMutedAt(input.current, input.now) ? null : { muteUntil: null };
  }
  return { muteUntil: input.now + until };
}

/** True while `muteUntil` is in the future, or while muted indefinitely. */
export function isHostNotificationsMutedAt(
  mute: HostNotificationMute | undefined,
  now: number,
): boolean {
  if (!mute) return false;
  return mute.muteUntil === null || mute.muteUntil > now;
}

export function isHostNotificationsMuted(profile: HostProfile, now: number): boolean {
  return isHostNotificationsMutedAt(profile.notifications, now);
}

/** Epoch ms when the mute ends, or null while muted indefinitely. */
export function hostMuteUntil(profile: HostProfile): number | null {
  return profile.notifications?.muteUntil ?? null;
}

/** Remaining mute time rounded up to minutes, or null while muted indefinitely. */
export function hostMuteRemaining(profile: HostProfile, now: number): number | null {
  if (!isHostNotificationsMuted(profile, now)) return null;
  const until = hostMuteUntil(profile);
  if (until === null) return null;
  return Math.max(1, Math.ceil((until - now) / 60_000));
}
