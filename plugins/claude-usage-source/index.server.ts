import type { PluginServerContext } from "@getpaseo/plugin/server";
import { signedOutClaudeReport, withInstalledClaudeAccount } from "./server/installed-account.js";
import { discover, fetchUsage } from "./server/usage.js";
import { inputSchema } from "./shared/input.js";

const CLAUDE_USAGE_CACHE_TTL_MS = 15 * 60_000;

export default function contribute(server: PluginServerContext) {
  server.registerUsageSource({
    id: "claude",
    label: "Claude",
    icon: "icon.svg",
    provider: "claude",
    providers: ["claude", "pi"],
    locatorEnvKeys: ["CLAUDE_CONFIG_DIR", "CLAUDE_SECURESTORAGE_CONFIG_DIR", "PI_CODING_AGENT_DIR"],
    cacheTtlMs: CLAUDE_USAGE_CACHE_TTL_MS,
    input: inputSchema,
    discover: async (scope) => withInstalledClaudeAccount(scope, await discover(scope)),
    fetch: async (input) => {
      const parsed = inputSchema.parse(input);
      const signedOut = signedOutClaudeReport(parsed);

      if (signedOut) {
        return signedOut;
      }

      return fetchUsage(parsed);
    },
  });
  return () => {};
}
