import { DaemonAuthenticationError } from "@getpaseo/client/internal/daemon-client";
import { describe, expect, it, vi } from "vitest";
import {
  applyDesktopDaemonPassword,
  type ApplyDesktopDaemonPasswordInput,
  type DaemonPasswordClient,
} from "./apply-password";

function clock() {
  let time = 0;
  return {
    now: () => time,
    sleep: async (ms: number) => {
      time += ms;
    },
  };
}

function client(pid: number, serverId = "host") {
  const identity = {};
  const value = {
    identity,
    pid,
    getDaemonStatus: async () => ({ pid: value.pid }),
    getServerId: () => serverId,
    restartServer: vi.fn(async () => undefined),
  };
  return value;
}

function scripted(
  reads: Array<{ client: DaemonPasswordClient | null; online: boolean }>,
): ApplyDesktopDaemonPasswordInput["readConnection"] {
  let index = 0;
  return () => {
    const current = reads[Math.min(index, reads.length - 1)];
    index += 1;
    if (!current) throw new Error("missing scripted connection");
    return current;
  };
}

function harness(
  overrides: Partial<ApplyDesktopDaemonPasswordInput> &
    Pick<ApplyDesktopDaemonPasswordInput, "readConnection">,
) {
  const events: string[] = [];
  const time = clock();
  const input: ApplyDesktopDaemonPasswordInput = {
    serverId: "host",
    password: "secret",
    replacing: false,
    writePassword: async () => {
      events.push("write");
    },
    setHostPassword: async () => {
      events.push("store");
    },
    restart: async () => {
      events.push("restart");
    },
    now: time.now,
    sleep: time.sleep,
    ...overrides,
  };
  return { events, input };
}

describe("applyDesktopDaemonPassword", () => {
  it("stores the password without restarting when this device is offline", async () => {
    const { events, input } = harness({
      readConnection: () => ({ client: null, online: false }),
    });

    await expect(applyDesktopDaemonPassword(input)).resolves.toBe("saved");
    expect(events).toEqual(["write", "store"]);
  });

  it("stores a first password before restarting, on the client that reconnected with it", async () => {
    const original = client(10);
    const next = client(10);
    const restarted: DaemonPasswordClient[] = [];
    const { events, input } = harness({
      readConnection: scripted([
        { client: original, online: true },
        { client: original, online: true },
        { client: null, online: false },
        { client: next, online: true },
      ]),
      restart: async (current) => {
        events.push("restart");
        restarted.push(current);
      },
    });

    await expect(applyDesktopDaemonPassword(input)).resolves.toBe("restarted");
    expect(events).toEqual(["write", "store", "restart"]);
    expect(restarted).toEqual([next]);
  });

  it("keeps a saved password when the restart itself fails", async () => {
    const original = client(10);
    const next = client(10);
    const { events, input } = harness({
      readConnection: scripted([
        { client: original, online: true },
        { client: null, online: false },
        { client: next, online: true },
      ]),
      restart: async () => {
        events.push("restart");
        throw new Error("restart failed");
      },
    });

    await expect(applyDesktopDaemonPassword(input)).resolves.toBe("saved");
    expect(events).toEqual(["write", "store", "restart"]);
  });

  it("restarts a daemon that already has a password before this device stores the new one", async () => {
    const original = client(10);
    const replacement = client(11);
    let stored = false;
    const { events, input } = harness({
      replacing: true,
      readConnection: () =>
        stored ? { client: replacement, online: true } : { client: original, online: true },
      setHostPassword: async () => {
        events.push("store");
        stored = true;
      },
    });
    original.restartServer.mockImplementation(async () => {
      events.push("restart");
      original.getDaemonStatus = async () => {
        throw Object.assign(new Error("lost"), { code: "DAEMON_CONNECTION_LOST" });
      };
    });

    await expect(applyDesktopDaemonPassword(input)).resolves.toBe("restarted");
    expect(events).toEqual(["write", "restart", "store"]);
    expect(original.restartServer).toHaveBeenCalledWith("settings_daemon_password");
  });

  it("treats an authentication failure on the old daemon as the moment to store the new password", async () => {
    const original = client(10);
    const replacement = client(22);
    let stored = false;
    const { events, input } = harness({
      replacing: true,
      readConnection: () =>
        stored ? { client: replacement, online: true } : { client: original, online: true },
      setHostPassword: async () => {
        events.push("store");
        stored = true;
      },
    });
    original.restartServer.mockImplementation(async () => {
      events.push("restart");
      original.getDaemonStatus = async () => {
        throw new DaemonAuthenticationError("incorrect_password");
      };
    });

    await expect(applyDesktopDaemonPassword(input)).resolves.toBe("restarted");
    expect(events).toEqual(["write", "restart", "store"]);
  });
});
