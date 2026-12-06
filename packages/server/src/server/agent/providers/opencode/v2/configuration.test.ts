import { describe, expect, test } from "vitest";

import { controls, permissionRules, requiresDedicatedV2Server } from "./configuration.js";

describe("OpenCode v2 permission rules", () => {
  test("maps authored native permissions and exact injected MCP grants", () => {
    expect(
      permissionRules({
        provider: "opencode",
        cwd: "/tmp/project",
        providerOptions: { permission: { bash: { pwd: "allow" }, task: "ask" } },
        toolPolicy: { preapproved: [{ server: "paseo.host", tool: "read/info" }] },
      }),
    ).toEqual([
      { action: "paseo_host_read_info", resource: "*", effect: "allow" },
      { action: "shell", resource: "pwd", effect: "allow" },
      { action: "subagent", resource: "*", effect: "ask" },
    ]);
  });

  test("denies a tool by its session name and drops an allow for the same action", () => {
    expect(
      permissionRules({
        provider: "opencode",
        cwd: "/tmp/project",
        deniedTools: ["local_beta", "bash"],
        mcpServers: { local: { type: "stdio", command: "node", args: [] } },
        providerOptions: { permission: { bash: "allow", question: "deny" } },
        toolPolicy: { preapproved: [{ kind: "mcp", server: "local", tool: "beta" }] },
      }),
    ).toEqual([
      { action: "question", resource: "*", effect: "deny" },
      { action: "local_beta", resource: "*", effect: "deny" },
      { action: "shell", resource: "*", effect: "deny" },
    ]);
  });
});

describe("OpenCode v2 helper isolation", () => {
  test("shares the helper for agent-identity environment only", () => {
    expect(
      requiresDedicatedV2Server(
        { provider: "opencode", cwd: "/tmp/project" },
        {
          agentId: "agent",
          env: {
            PASEO_AGENT_ID: "agent",
            PASEO_AGENT_CWD: "/tmp/project",
            PASEO_WORKSPACE_ID: "ws-1",
          },
        },
      ),
    ).toBe(false);
  });

  test("dedicates a helper for any other process environment", () => {
    expect(
      requiresDedicatedV2Server(
        { provider: "opencode", cwd: "/tmp/project" },
        { agentId: "agent", env: { CUSTOM_FLAG: "1" } },
      ),
    ).toBe(true);
  });

  test("dedicates a helper when the session carries custom MCP", () => {
    expect(
      requiresDedicatedV2Server({
        provider: "opencode",
        cwd: "/tmp/project",
        mcpServers: { custom: { type: "stdio", command: "custom", args: [] } },
      }),
    ).toBe(true);
  });
});

describe("OpenCode v2 controls", () => {
  test("describes the auto-accept toggle over the auto_accept option", () => {
    expect(controls).toEqual([
      { type: "toggle", key: "auto_accept", label: "Auto-accept", desktopTrigger: "label" },
    ]);
  });
});
