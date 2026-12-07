import { hashDaemonPassword } from "@getpaseo/server/auth";
import { readPersistedConfig, savePersistedConfig } from "@getpaseo/server/configuration";

export function isDesktopDaemonPasswordConfigured(home: string): boolean {
  const password = readPersistedConfig(home).daemon?.auth?.password;
  return typeof password === "string" && password.length > 0;
}

export function writeDesktopDaemonPassword(home: string, password: string): void {
  if (password.length === 0) {
    throw new Error("Password cannot be empty.");
  }
  const persisted = readPersistedConfig(home);
  savePersistedConfig(home, {
    ...persisted,
    daemon: {
      ...persisted.daemon,
      auth: {
        ...persisted.daemon?.auth,
        password: hashDaemonPassword(password),
      },
    },
  });
}
