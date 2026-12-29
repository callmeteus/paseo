export const OTA_CHANNELS = ["stable", "nightly", "homolog"] as const;

export type OtaChannel = (typeof OTA_CHANNELS)[number];

export const DEFAULT_OTA_CHANNEL: OtaChannel = "homolog";

export const OTA_CHANNEL_HEADER = "expo-channel-name";

export function isOtaChannel(value: string): value is OtaChannel {
  return OTA_CHANNELS.some((channel) => channel === value);
}

export function resolveOtaChannel(value: string | null | undefined): OtaChannel {
  if (value && isOtaChannel(value)) {
    return value;
  }
  return DEFAULT_OTA_CHANNEL;
}
