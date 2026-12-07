import { getConnectionAuthFailureReason } from "@/utils/test-daemon-connection";

const REPLACEMENT_TIMEOUT_MS = 600_000;
const CLIENT_SWITCH_TIMEOUT_MS = 20_000;
const POLL_MS = 250;
const RESTART_REASON = "settings_daemon_password";

export type DaemonPasswordApplyResult = "restarted" | "saved";

export interface DaemonPasswordClient {
  readonly identity: object;
  getDaemonStatus(): Promise<{ pid: number }>;
  getServerId(): string;
  restartServer(reason: string): Promise<void>;
}

export interface ApplyDesktopDaemonPasswordInput {
  serverId: string;
  password: string;
  replacing: boolean;
  writePassword(password: string): Promise<void>;
  setHostPassword(serverId: string, password: string): Promise<void>;
  readConnection(): { client: DaemonPasswordClient | null; online: boolean };
  restart(client: DaemonPasswordClient): Promise<void>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * The running daemon keeps the hash it loaded at startup. A daemon that already
 * has a password must be restarted before this device stores the new one:
 * switching first reconnects with the new password while the old process still
 * has the old hash, and that rejection sticks.
 */
export async function applyDesktopDaemonPassword(
  input: ApplyDesktopDaemonPasswordInput,
): Promise<DaemonPasswordApplyResult> {
  await input.writePassword(input.password);
  const current = input.readConnection();
  if (!current.online || !current.client) {
    await input.setHostPassword(input.serverId, input.password);
    return "saved";
  }
  if (!input.replacing) {
    await input.setHostPassword(input.serverId, input.password);
    const client = await waitForPasswordClient(input, current.client);
    if (!client) return "saved";
    try {
      await input.restart(client);
    } catch (error) {
      console.error("[DaemonPassword] restart failed", error);
      return "saved";
    }
    return "restarted";
  }
  const restarted = await restartBeforeStoringPassword(input, current.client);
  return restarted ? "restarted" : "saved";
}

async function waitForPasswordClient(
  input: ApplyDesktopDaemonPasswordInput,
  previous: DaemonPasswordClient,
): Promise<DaemonPasswordClient | null> {
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? delay;
  const deadline = now() + CLIENT_SWITCH_TIMEOUT_MS;
  let leftOnline = false;
  while (now() < deadline) {
    const connection = input.readConnection();
    if (!connection.online || !connection.client) {
      leftOnline = true;
    } else if (leftOnline || connection.client.identity !== previous.identity) {
      return connection.client;
    }
    await sleep(POLL_MS);
  }
  const connection = input.readConnection();
  return connection.online ? connection.client : null;
}

async function restartBeforeStoringPassword(
  input: ApplyDesktopDaemonPasswordInput,
  client: DaemonPasswordClient,
): Promise<boolean> {
  const previousPid = (await client.getDaemonStatus()).pid;
  if (client.getServerId() !== input.serverId) {
    throw new Error("Daemon identity changed");
  }
  try {
    await client.restartServer(RESTART_REASON);
  } catch (error) {
    if (!isTransientDaemonError(error)) throw error;
  }
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? delay;
  const deadline = now() + REPLACEMENT_TIMEOUT_MS;
  let stored = false;
  while (now() < deadline) {
    if (!stored) {
      if (!(await connectionDropped(client, previousPid))) {
        await sleep(POLL_MS);
        continue;
      }
      await input.setHostPassword(input.serverId, input.password);
      stored = true;
    }
    const live = input.readConnection().client;
    if (!live) {
      await sleep(POLL_MS);
      continue;
    }
    try {
      const status = await live.getDaemonStatus();
      if (live.getServerId() === input.serverId && status.pid !== previousPid) return true;
    } catch (error) {
      if (!isTransientDaemonError(error) && !getConnectionAuthFailureReason(error)) throw error;
    }
    await sleep(POLL_MS);
  }
  if (!stored) throw new Error("Daemon restart did not start.");
  return false;
}

async function connectionDropped(
  client: DaemonPasswordClient,
  previousPid: number,
): Promise<boolean> {
  try {
    const status = await client.getDaemonStatus();
    return status.pid !== previousPid;
  } catch (error) {
    if (isTransientDaemonError(error) || getConnectionAuthFailureReason(error)) return true;
    throw error;
  }
}

function isTransientDaemonError(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    ["DAEMON_CONNECTION_LOST", "DAEMON_REQUEST_TIMEOUT"].includes(String(error.code)),
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
