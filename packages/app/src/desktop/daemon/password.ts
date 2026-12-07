import { invokeDesktopCommand } from "@/desktop/electron/invoke";

export interface DaemonPasswordDraft {
  password: string;
  confirmation: string;
}

export type DaemonPasswordValidation =
  | { ok: true; password: string }
  | { ok: false; reason: "empty" | "mismatch" };

export function validateDaemonPasswordDraft(draft: DaemonPasswordDraft): DaemonPasswordValidation {
  if (draft.password.length === 0) {
    return { ok: false, reason: "empty" };
  }
  if (draft.password !== draft.confirmation) {
    return { ok: false, reason: "mismatch" };
  }
  return { ok: true, password: draft.password };
}

export async function getDesktopDaemonPasswordConfigured(): Promise<boolean> {
  const raw: unknown = await invokeDesktopCommand("desktop_daemon_password_status");
  if (raw === null || typeof raw !== "object" || !("configured" in raw)) return false;
  return raw.configured === true;
}

export async function setDesktopDaemonPassword(password: string): Promise<void> {
  await invokeDesktopCommand("set_desktop_daemon_password", { password });
}
