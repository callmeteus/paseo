import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import type { AppReleaseChannel } from "../features/app-update-types.js";
import type { OverlayPreset } from "../window/overlay-window.js";

export type DesktopUpdateMode = "automatic" | "notify" | "off";

/** Configuração persistida do overlay de chats flutuantes. */
export interface OverlaySettings {
  enabled: boolean;
  position: OverlayPreset;
  margin: number;
  cornerOffset: number;
  animations: boolean;
  messagePreviews: boolean;
  stickyAwaitingInput: boolean;
  serverId: string | null;
  hiddenAgentIds: string[];
}

export interface DesktopSettings {
  releaseChannel: AppReleaseChannel;
  updates: {
    mode: DesktopUpdateMode;
  };
  notifications: {
    playSound: boolean;
  };
  daemon: {
    manageBuiltInDaemon: boolean;
    keepRunningAfterQuit: boolean;
  };
  overlay: OverlaySettings;
}

interface DesktopSettingsPatch {
  releaseChannel?: AppReleaseChannel;
  updates?: Partial<DesktopSettings["updates"]>;
  notifications?: Partial<DesktopSettings["notifications"]>;
  daemon?: Partial<DesktopSettings["daemon"]>;
  overlay?: Partial<OverlaySettings>;
}

export interface DesktopSettingsStore {
  get(): Promise<DesktopSettings>;
  patch(patch: unknown): Promise<DesktopSettings>;
  migrateLegacyRendererSettings(legacySettings: unknown): Promise<DesktopSettings>;
}

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  releaseChannel: "stable",
  updates: {
    mode: "automatic",
  },
  notifications: {
    playSound: true,
  },
  daemon: {
    manageBuiltInDaemon: true,
    keepRunningAfterQuit: false,
  },
  overlay: {
    enabled: false,
    position: "top-right",
    margin: 24,
    cornerOffset: 72,
    animations: true,
    messagePreviews: true,
    stickyAwaitingInput: true,
    serverId: null,
    hiddenAgentIds: [],
  },
};

const DESKTOP_SETTINGS_FILENAME = "desktop-settings.json";

const OVERLAY_PRESET_VALUES = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "top-center",
  "bottom-center",
] as const;

// Beta was retired for Nightly. A stored "beta" falls back to Stable, so former
// Beta users stay on Stable until they choose Nightly. Homolog stays a fork channel.
interface StoredDesktopSettings extends DesktopSettings {
  [key: string]: unknown;
}

interface PersistedDesktopSettingsDocument {
  version: 1;
  settings: StoredDesktopSettings;
  migrations: {
    legacyRendererSettingsImported: boolean;
    daemonStopOnQuitDefaultApplied: boolean;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function coerceReleaseChannel(value: unknown): AppReleaseChannel | null {
  return value === "stable" || value === "nightly" || value === "homolog" ? value : null;
}

function coerceUpdateMode(value: unknown): DesktopUpdateMode | null {
  return value === "automatic" || value === "notify" || value === "off" ? value : null;
}

function coerceBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function isOverlayPresetValue(value: string): value is OverlayPreset {
  return OVERLAY_PRESET_VALUES.some((preset) => preset === value);
}

function coerceBoundedNumber(value: unknown, minimum: number, maximum: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    return null;
  }
  return Math.round(value);
}

function parseOverlaySettings(raw: unknown): OverlaySettings {
  if (!isRecord(raw)) {
    return { ...DEFAULT_DESKTOP_SETTINGS.overlay, hiddenAgentIds: [] };
  }

  const position =
    typeof raw.position === "string" && isOverlayPresetValue(raw.position)
      ? raw.position
      : DEFAULT_DESKTOP_SETTINGS.overlay.position;
  const hiddenAgentIds =
    Array.isArray(raw.hiddenAgentIds) && raw.hiddenAgentIds.every((id) => typeof id === "string")
      ? [...raw.hiddenAgentIds]
      : [];

  return {
    enabled: coerceBoolean(raw.enabled) ?? DEFAULT_DESKTOP_SETTINGS.overlay.enabled,
    position,
    margin: coerceBoundedNumber(raw.margin, 0, 320) ?? DEFAULT_DESKTOP_SETTINGS.overlay.margin,
    cornerOffset:
      coerceBoundedNumber(raw.cornerOffset, 0, 600) ??
      DEFAULT_DESKTOP_SETTINGS.overlay.cornerOffset,
    animations: coerceBoolean(raw.animations) ?? DEFAULT_DESKTOP_SETTINGS.overlay.animations,
    messagePreviews:
      coerceBoolean(raw.messagePreviews) ?? DEFAULT_DESKTOP_SETTINGS.overlay.messagePreviews,
    stickyAwaitingInput:
      coerceBoolean(raw.stickyAwaitingInput) ??
      DEFAULT_DESKTOP_SETTINGS.overlay.stickyAwaitingInput,
    serverId:
      raw.serverId === null || typeof raw.serverId === "string"
        ? raw.serverId
        : DEFAULT_DESKTOP_SETTINGS.overlay.serverId,
    hiddenAgentIds,
  };
}

function parseStoredSettings(raw: unknown): StoredDesktopSettings {
  if (!isRecord(raw)) return buildDefaultSettings();
  const rawUpdates = isRecord(raw.updates) ? raw.updates : undefined;
  const rawNotifications = isRecord(raw.notifications) ? raw.notifications : undefined;
  const rawDaemon = isRecord(raw.daemon) ? raw.daemon : undefined;
  const releaseChannel =
    coerceReleaseChannel(raw.releaseChannel) ?? DEFAULT_DESKTOP_SETTINGS.releaseChannel;
  const updateMode =
    (rawUpdates ? coerceUpdateMode(rawUpdates.mode) : null) ??
    DEFAULT_DESKTOP_SETTINGS.updates.mode;
  const playSound =
    (rawNotifications ? coerceBoolean(rawNotifications.playSound) : null) ??
    DEFAULT_DESKTOP_SETTINGS.notifications.playSound;
  const manageBuiltInDaemon =
    (rawDaemon ? coerceBoolean(rawDaemon.manageBuiltInDaemon) : null) ??
    DEFAULT_DESKTOP_SETTINGS.daemon.manageBuiltInDaemon;
  const keepRunningAfterQuit =
    (rawDaemon ? coerceBoolean(rawDaemon.keepRunningAfterQuit) : null) ??
    DEFAULT_DESKTOP_SETTINGS.daemon.keepRunningAfterQuit;

  return {
    ...raw,
    releaseChannel,
    updates: {
      ...rawUpdates,
      mode: updateMode,
    },
    notifications: {
      ...rawNotifications,
      playSound,
    },
    daemon: {
      ...rawDaemon,
      manageBuiltInDaemon,
      keepRunningAfterQuit,
    },
    overlay: parseOverlaySettings(raw.overlay),
  };
}

function parseMigrations(raw: unknown): PersistedDesktopSettingsDocument["migrations"] {
  if (!isRecord(raw)) {
    return {
      legacyRendererSettingsImported: false,
      daemonStopOnQuitDefaultApplied: false,
    };
  }
  return {
    ...raw,
    legacyRendererSettingsImported: coerceBoolean(raw.legacyRendererSettingsImported) ?? false,
    daemonStopOnQuitDefaultApplied: coerceBoolean(raw.daemonStopOnQuitDefaultApplied) ?? false,
  };
}

function parsePersistedDocument(raw: unknown): PersistedDesktopSettingsDocument {
  if (!isRecord(raw)) return buildDefaultDocument();
  return {
    ...raw,
    version: 1,
    settings: parseStoredSettings(raw.settings),
    migrations: parseMigrations(raw.migrations),
  };
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error;
}

function coerceOverlayPatch(input: unknown): Partial<OverlaySettings> {
  if (!isRecord(input)) {
    return {};
  }

  const patch: Partial<OverlaySettings> = {};
  const enabled = coerceBoolean(input.enabled);
  if (enabled !== null) {
    patch.enabled = enabled;
  }
  if (typeof input.position === "string" && isOverlayPresetValue(input.position)) {
    patch.position = input.position;
  }
  const margin = coerceBoundedNumber(input.margin, 0, 320);
  if (margin !== null) {
    patch.margin = margin;
  }
  const cornerOffset = coerceBoundedNumber(input.cornerOffset, 0, 600);
  if (cornerOffset !== null) {
    patch.cornerOffset = cornerOffset;
  }
  const animations = coerceBoolean(input.animations);
  if (animations !== null) {
    patch.animations = animations;
  }
  const messagePreviews = coerceBoolean(input.messagePreviews);
  if (messagePreviews !== null) {
    patch.messagePreviews = messagePreviews;
  }
  const stickyAwaitingInput = coerceBoolean(input.stickyAwaitingInput);
  if (stickyAwaitingInput !== null) {
    patch.stickyAwaitingInput = stickyAwaitingInput;
  }
  if (input.serverId === null || typeof input.serverId === "string") {
    patch.serverId = input.serverId;
  }
  if (
    Array.isArray(input.hiddenAgentIds) &&
    input.hiddenAgentIds.every((id) => typeof id === "string")
  ) {
    patch.hiddenAgentIds = [...input.hiddenAgentIds];
  }

  return patch;
}

function buildDefaultSettings(): StoredDesktopSettings {
  return {
    releaseChannel: DEFAULT_DESKTOP_SETTINGS.releaseChannel,
    updates: { ...DEFAULT_DESKTOP_SETTINGS.updates },
    notifications: { ...DEFAULT_DESKTOP_SETTINGS.notifications },
    daemon: { ...DEFAULT_DESKTOP_SETTINGS.daemon },
    overlay: { ...DEFAULT_DESKTOP_SETTINGS.overlay, hiddenAgentIds: [] },
  };
}

function buildDefaultDocument(): PersistedDesktopSettingsDocument {
  return {
    version: 1,
    settings: buildDefaultSettings(),
    migrations: {
      legacyRendererSettingsImported: false,
      daemonStopOnQuitDefaultApplied: true,
    },
  };
}

function toDesktopSettings(stored: StoredDesktopSettings): DesktopSettings {
  return {
    releaseChannel: stored.releaseChannel,
    updates: { mode: stored.updates.mode },
    notifications: { playSound: stored.notifications.playSound },
    daemon: {
      manageBuiltInDaemon: stored.daemon.manageBuiltInDaemon,
      keepRunningAfterQuit: stored.daemon.keepRunningAfterQuit,
    },
    overlay: {
      enabled: stored.overlay.enabled,
      position: stored.overlay.position,
      margin: stored.overlay.margin,
      cornerOffset: stored.overlay.cornerOffset,
      animations: stored.overlay.animations,
      messagePreviews: stored.overlay.messagePreviews,
      stickyAwaitingInput: stored.overlay.stickyAwaitingInput,
      serverId: stored.overlay.serverId,
      hiddenAgentIds: [...stored.overlay.hiddenAgentIds],
    },
  };
}

function coerceDesktopSettingsPatch(input: unknown): DesktopSettingsPatch {
  if (!isRecord(input)) {
    return {};
  }

  const patch: DesktopSettingsPatch = {};
  const releaseChannel = coerceReleaseChannel(input.releaseChannel);
  if (releaseChannel) {
    patch.releaseChannel = releaseChannel;
  }

  if (isRecord(input.updates)) {
    const mode = coerceUpdateMode(input.updates.mode);
    if (mode) {
      patch.updates = { mode };
    }
  }

  if (isRecord(input.notifications)) {
    const playSound = coerceBoolean(input.notifications.playSound);
    if (playSound !== null) {
      patch.notifications = { playSound };
    }
  }

  if (isRecord(input.daemon)) {
    const daemonPatch: Partial<DesktopSettings["daemon"]> = {};
    const manageBuiltInDaemon = coerceBoolean(input.daemon.manageBuiltInDaemon);
    if (manageBuiltInDaemon !== null) {
      daemonPatch.manageBuiltInDaemon = manageBuiltInDaemon;
    }
    const keepRunningAfterQuit = coerceBoolean(input.daemon.keepRunningAfterQuit);
    if (keepRunningAfterQuit !== null) {
      daemonPatch.keepRunningAfterQuit = keepRunningAfterQuit;
    }
    if (Object.keys(daemonPatch).length > 0) {
      patch.daemon = daemonPatch;
    }
  }

  const overlayPatch = coerceOverlayPatch(input.overlay);
  if (Object.keys(overlayPatch).length > 0) {
    patch.overlay = overlayPatch;
  }

  return patch;
}

function pickDesktopSettingsFromLegacyRendererSettings(
  legacySettings: unknown,
): DesktopSettingsPatch {
  if (!isRecord(legacySettings)) {
    return {};
  }

  const patch: DesktopSettingsPatch = {};
  const releaseChannel = coerceReleaseChannel(legacySettings.releaseChannel);
  if (releaseChannel) {
    patch.releaseChannel = releaseChannel;
  }

  const manageBuiltInDaemon = coerceBoolean(legacySettings.manageBuiltInDaemon);
  if (manageBuiltInDaemon !== null) {
    patch.daemon = { manageBuiltInDaemon };
  }

  return patch;
}

function mergeDesktopSettings(
  current: StoredDesktopSettings,
  patch: DesktopSettingsPatch,
): StoredDesktopSettings {
  return {
    ...current,
    releaseChannel: patch.releaseChannel ?? current.releaseChannel,
    updates: { ...current.updates, ...patch.updates },
    notifications: { ...current.notifications, ...patch.notifications },
    daemon: { ...current.daemon, ...patch.daemon },
    overlay: {
      ...current.overlay,
      ...patch.overlay,
      hiddenAgentIds: patch.overlay?.hiddenAgentIds ?? current.overlay.hiddenAgentIds,
    },
  };
}

function hasLegacyRendererOwnedPatch(patch: DesktopSettingsPatch): boolean {
  return patch.releaseChannel !== undefined || patch.daemon?.manageBuiltInDaemon !== undefined;
}

function applyDaemonStopOnQuitDefault(
  document: PersistedDesktopSettingsDocument,
): PersistedDesktopSettingsDocument {
  return {
    ...document,
    settings: {
      ...document.settings,
      daemon: {
        ...document.settings.daemon,
        keepRunningAfterQuit: DEFAULT_DESKTOP_SETTINGS.daemon.keepRunningAfterQuit,
      },
    },
    migrations: { ...document.migrations, daemonStopOnQuitDefaultApplied: true },
  };
}

export function createDesktopSettingsStore({
  userDataPath,
}: {
  userDataPath: string;
}): DesktopSettingsStore {
  const filePath = path.join(userDataPath, DESKTOP_SETTINGS_FILENAME);
  let cachedDocument: PersistedDesktopSettingsDocument | null = null;
  let operationQueue: Promise<void> = Promise.resolve();

  function enqueueOperation<T>(operation: () => Promise<T>): Promise<T> {
    const result = operationQueue.then(operation, operation);
    operationQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async function writeDocument(document: PersistedDesktopSettingsDocument): Promise<void> {
    await mkdir(userDataPath, { recursive: true });
    const tempFilePath = `${filePath}.tmp.${process.pid}.${randomUUID()}`;
    await writeFile(tempFilePath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
    await rename(tempFilePath, filePath);
    cachedDocument = document;
  }

  async function loadDocumentUnlocked({
    recoverUnreadable = false,
  } = {}): Promise<PersistedDesktopSettingsDocument> {
    if (cachedDocument) {
      return cachedDocument;
    }

    let document: PersistedDesktopSettingsDocument;
    try {
      const raw = await readFile(filePath, "utf8");
      document = parsePersistedDocument(JSON.parse(raw));
    } catch (error) {
      if (!recoverUnreadable && (!isNodeError(error) || error.code !== "ENOENT")) {
        throw error;
      }
      const defaults = buildDefaultDocument();
      await writeDocument(defaults);
      return defaults;
    }

    if (!document.migrations.daemonStopOnQuitDefaultApplied) {
      const migrated = applyDaemonStopOnQuitDefault(document);
      await writeDocument(migrated);
      return migrated;
    }

    cachedDocument = document;
    return document;
  }

  return {
    async get(): Promise<DesktopSettings> {
      const document = await enqueueOperation(() => loadDocumentUnlocked());
      return toDesktopSettings(document.settings);
    },

    async patch(patch: unknown): Promise<DesktopSettings> {
      return enqueueOperation(async () => {
        const current = await loadDocumentUnlocked();
        const coercedPatch = coerceDesktopSettingsPatch(patch);
        const next = mergeDesktopSettings(current.settings, coercedPatch);
        await writeDocument({
          ...current,
          settings: next,
          migrations: {
            ...current.migrations,
            legacyRendererSettingsImported:
              current.migrations.legacyRendererSettingsImported ||
              hasLegacyRendererOwnedPatch(coercedPatch),
          },
        });
        return toDesktopSettings(next);
      });
    },

    async migrateLegacyRendererSettings(legacySettings: unknown): Promise<DesktopSettings> {
      return enqueueOperation(async () => {
        const current = await loadDocumentUnlocked({ recoverUnreadable: true });
        if (current.migrations.legacyRendererSettingsImported) {
          return toDesktopSettings(current.settings);
        }

        const next = mergeDesktopSettings(
          current.settings,
          pickDesktopSettingsFromLegacyRendererSettings(legacySettings),
        );
        await writeDocument({
          ...current,
          settings: next,
          migrations: {
            ...current.migrations,
            legacyRendererSettingsImported: true,
          },
        });
        return toDesktopSettings(next);
      });
    },
  };
}
