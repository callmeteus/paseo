import { editPersistedConfig } from "@getpaseo/server/configuration";
import { resolvePaseoHome } from "@getpaseo/server/daemon-control";
import type { DesktopSettingsStore } from "./desktop-settings.js";

export interface DesktopCommandContext {
  senderWebContentsId?: number;
}

export type DesktopCommandHandler = (
  args?: Record<string, unknown>,
  context?: DesktopCommandContext,
) => unknown;

function persistReleaseChannelToConfig(channel: string): void {
  editPersistedConfig(resolvePaseoHome(process.env), "updates.channel", { value: channel });
}

export function createDesktopSettingsCommandHandlers({
  settingsStore,
  persistUpdateChannel = persistReleaseChannelToConfig,
}: {
  settingsStore: DesktopSettingsStore;
  persistUpdateChannel?: (channel: string) => void;
}): Record<string, DesktopCommandHandler> {
  return {
    get_desktop_settings: () => settingsStore.get(),
    patch_desktop_settings: async (args) => {
      const next = await settingsStore.patch(args);
      if (typeof args?.releaseChannel === "string") {
        persistUpdateChannel(next.releaseChannel);
      }
      return next;
    },
    migrate_legacy_desktop_settings: (args) => settingsStore.migrateLegacyRendererSettings(args),
  };
}
