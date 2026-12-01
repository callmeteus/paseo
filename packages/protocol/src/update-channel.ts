export const UPDATE_CHANNELS = ["stable", "beta", "homolog"] as const;

export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];

export const DEFAULT_UPDATE_CHANNEL: UpdateChannel = "stable";

export const UPDATE_CHANNEL_ENV = "PASEO_UPDATE_CHANNEL";

export function parseUpdateChannel(value: unknown): UpdateChannel | null {
  if (value === "stable" || value === "beta" || value === "homolog") {
    return value;
  }
  return null;
}

/**
 * Env wins, then a persisted config/settings value, then stable.
 *
 * Homolog compiles from the fork's develop branch. It is not a GitHub Release channel.
 */
export function resolveUpdateChannel(input: {
  env?: string | undefined;
  persisted?: string | undefined;
}): UpdateChannel {
  return (
    parseUpdateChannel(input.env) ?? parseUpdateChannel(input.persisted) ?? DEFAULT_UPDATE_CHANNEL
  );
}
