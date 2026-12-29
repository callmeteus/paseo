import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_OTA_CHANNEL,
  OTA_CHANNEL_HEADER,
  OTA_CHANNELS,
  resolveOtaChannel,
} from "./ota-channels";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function loadOtaConfig(): {
  channels: unknown;
  defaultChannel: unknown;
  channelHeader: unknown;
} {
  const require = createRequire(import.meta.url);
  const loaded: unknown = require("../../ota-config.js");
  if (!isRecord(loaded)) {
    throw new Error("ota-config.js did not export an object");
  }
  return {
    channels: loaded.channels,
    defaultChannel: loaded.defaultChannel,
    channelHeader: loaded.channelHeader,
  };
}

describe("OTA channel constants", () => {
  it("matches packages/app/ota-config.js so the app and native config cannot drift", () => {
    const otaConfig = loadOtaConfig();
    expect([...OTA_CHANNELS]).toEqual(otaConfig.channels);
    expect(DEFAULT_OTA_CHANNEL).toBe(otaConfig.defaultChannel);
    expect(OTA_CHANNEL_HEADER).toBe(otaConfig.channelHeader);
  });

  it("falls back to the default channel when the native value is missing or unknown", () => {
    expect(resolveOtaChannel("stable")).toBe("stable");
    expect(resolveOtaChannel("nightly")).toBe("nightly");
    expect(resolveOtaChannel("homolog")).toBe("homolog");
    expect(resolveOtaChannel(null)).toBe(DEFAULT_OTA_CHANNEL);
    expect(resolveOtaChannel("")).toBe(DEFAULT_OTA_CHANNEL);
    expect(resolveOtaChannel("beta")).toBe(DEFAULT_OTA_CHANNEL);
  });
});
