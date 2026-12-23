import { describe, expect, it } from "vitest";
import type { HostProfile } from "@/types/host-connection";
import {
  hostMuteRemaining,
  isHostNotificationsMuted,
  nextHostMute,
} from "@/hosts/host-notifications";

function host(notifications?: HostProfile["notifications"]): HostProfile {
  return {
    serverId: "srv",
    label: "srv",
    appearance: { color: "none", badgeDisplay: null },
    ...(notifications ? { notifications } : {}),
    lifecycle: {},
    connections: [],
    preferredConnectionId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("nextHostMute", () => {
  const now = 1_000_000;

  it("writes a deadline for a fixed duration", () => {
    const next = nextHostMute({ current: undefined, duration: 900_000, now });
    expect(next).toEqual({ muteUntil: now + 900_000 });
  });

  it("writes an indefinite mute once", () => {
    const next = nextHostMute({ current: undefined, duration: "indefinite", now });
    expect(next).toEqual({ muteUntil: null });
    // Already muted indefinitely: picking it again is not a write.
    expect(nextHostMute({ current: next!, duration: "indefinite", now })).toBeNull();
  });

  it("picking a fixed duration again refreshes the deadline", () => {
    const current = { muteUntil: now + 10_000 };
    expect(nextHostMute({ current, duration: 900_000, now })).toEqual({
      muteUntil: now + 900_000,
    });
  });

  it("resume clears a mute and is a no-op when unmuted", () => {
    expect(nextHostMute({ current: { muteUntil: null }, duration: "resume", now })).toEqual({
      muteUntil: null,
    });
    expect(nextHostMute({ current: undefined, duration: "resume", now })).toBeNull();
  });
});

describe("isHostNotificationsMuted", () => {
  const now = 1_000_000;

  it("is false without a mute or an expired deadline", () => {
    expect(isHostNotificationsMuted(host(), now)).toBe(false);
    expect(isHostNotificationsMuted(host({ muteUntil: now }), now)).toBe(false);
  });

  it("is true while a deadline is in the future or indefinite", () => {
    expect(isHostNotificationsMuted(host({ muteUntil: now + 1 }), now)).toBe(true);
    expect(isHostNotificationsMuted(host({ muteUntil: null }), now)).toBe(true);
  });
});

describe("hostMuteRemaining", () => {
  const now = 1_000_000;

  it("returns null while unmuted or muted indefinitely", () => {
    expect(hostMuteRemaining(host(), now)).toBeNull();
    expect(hostMuteRemaining(host({ muteUntil: null }), now)).toBeNull();
  });

  it("rounds the remaining time up to minutes", () => {
    expect(hostMuteRemaining(host({ muteUntil: now + 61_000 }), now)).toBe(2);
    expect(hostMuteRemaining(host({ muteUntil: now + 90_000 }), now)).toBe(2);
  });
});
