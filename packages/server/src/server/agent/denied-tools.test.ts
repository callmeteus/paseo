import { describe, expect, test } from "vitest";

import {
  DeniedToolsUnsupportedError,
  assertDeniedToolsSupported,
  claudeDisallowedTools,
  openCodeDeniedPermissions,
} from "./denied-tools.js";

describe("denied tools", () => {
  test("OpenCode denies a builtin under its v2 name and leaves it unprefixed", () => {
    expect(
      openCodeDeniedPermissions({
        deniedTools: ["bash", "question"],
        mcpServers: ["local"],
        sanitize: true,
      }),
    ).toEqual([
      { permission: "shell", pattern: "*", action: "deny" },
      { permission: "question", pattern: "*", action: "deny" },
    ]);
  });

  test("OpenCode v1 keeps the builtin name the v1 permission object uses", () => {
    expect(
      openCodeDeniedPermissions({
        deniedTools: ["bash"],
        mcpServers: ["local"],
        sanitize: false,
      }),
    ).toEqual([{ permission: "bash", pattern: "*", action: "deny" }]);
  });

  test("OpenCode prefixes an MCP tool with each server unless the name already has that prefix", () => {
    expect(
      openCodeDeniedPermissions({
        deniedTools: ["beta", "local_beta"],
        mcpServers: ["local", "e7.host"],
        sanitize: true,
      }),
    ).toEqual([
      { permission: "beta", pattern: "*", action: "deny" },
      { permission: "local_beta", pattern: "*", action: "deny" },
      { permission: "e7_host_beta", pattern: "*", action: "deny" },
      { permission: "e7_host_local_beta", pattern: "*", action: "deny" },
    ]);
  });

  test("Claude unions denied names into disallowedTools without dropping existing ones", () => {
    expect(
      claudeDisallowedTools(["WebFetch"], [["AskUserQuestion"], ["Bash", "WebFetch"]]),
    ).toEqual(["WebFetch", "AskUserQuestion", "Bash"]);
    expect(claudeDisallowedTools(undefined, [undefined])).toBeUndefined();
  });

  test("a provider that cannot deny tools fails only when the list is non-empty", () => {
    expect(() => assertDeniedToolsSupported("codex", false, undefined)).not.toThrow();
    expect(() => assertDeniedToolsSupported("codex", false, [])).not.toThrow();
    expect(() => assertDeniedToolsSupported("opencode", true, ["bash"])).not.toThrow();
    expect(() => assertDeniedToolsSupported("codex", false, ["bash"])).toThrow(
      DeniedToolsUnsupportedError,
    );
    expect(() => assertDeniedToolsSupported("codex", false, ["bash"])).toThrow(
      "Provider 'codex' cannot deny tools",
    );
  });
});
