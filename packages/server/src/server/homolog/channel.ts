import { resolveUpdateChannel, type UpdateChannel } from "@getpaseo/protocol/update-channel";
import { readPersistedConfig } from "../persisted-config.js";

export function resolveHomologUpdateChannel(input: {
  env?: NodeJS.ProcessEnv;
  paseoHome?: string;
}): UpdateChannel {
  const env = input.env ?? process.env;
  const persisted = input.paseoHome
    ? readPersistedConfig(input.paseoHome, { defaultsIfMissing: true }).updates?.channel
    : undefined;
  return resolveUpdateChannel({
    env: env.PASEO_UPDATE_CHANNEL,
    persisted,
  });
}

export function isHomologChannel(input: { env?: NodeJS.ProcessEnv; paseoHome?: string }): boolean {
  return resolveHomologUpdateChannel(input) === "homolog";
}
