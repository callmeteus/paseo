import { describe, expect, test } from "vitest";

import type { AgentSessionConfig } from "./agent-sdk-types.js";
import {
  hasInternalPaseoMcpServer,
  stripInternalPaseoMcpServer,
  withRuntimePaseoMcpServer,
} from "./runtime-mcp-config.js";

const BASE_CONFIG: AgentSessionConfig = {
  provider: "claude",
  cwd: "/tmp/agent",
};

describe("withRuntimePaseoMcpServer", () => {
  test("injects the paseo MCP server without callerAgentId in the URL and with a bearer header", () => {
    const result = withRuntimePaseoMcpServer({
      config: BASE_CONFIG,
      mcpBaseUrl: "http://127.0.0.1:17000/_internal/mcp/agents",
      mcpAuthToken: "cap-token",
    });

    expect(result.mcpServers?.paseo).toEqual({
      type: "http",
      url: "http://127.0.0.1:17000/_internal/mcp/agents",
      headers: { Authorization: "Bearer cap-token" },
    });
    expect(hasInternalPaseoMcpServer(result)).toBe(true);
  });

  test("omits the header when no token is available", () => {
    const result = withRuntimePaseoMcpServer({
      config: BASE_CONFIG,
      mcpBaseUrl: "http://127.0.0.1:17000/_internal/mcp/agents",
      mcpAuthToken: null,
    });

    expect(result.mcpServers?.paseo).toEqual({
      type: "http",
      url: "http://127.0.0.1:17000/_internal/mcp/agents",
    });
  });

  test("does not inject when no MCP base URL is configured", () => {
    const result = withRuntimePaseoMcpServer({
      config: BASE_CONFIG,
      mcpBaseUrl: null,
      mcpAuthToken: "cap-token",
    });

    expect(result.mcpServers).toBeUndefined();
    expect(hasInternalPaseoMcpServer(result)).toBe(false);
  });

  test("strips internal paseo MCP servers with or without query params and bearer headers", () => {
    const strippedNew = stripInternalPaseoMcpServer({
      ...BASE_CONFIG,
      mcpServers: {
        paseo: {
          type: "http",
          url: "http://127.0.0.1:17000/_internal/mcp/agents",
          headers: { Authorization: "Bearer secret-agent-token" },
        },
        custom: {
          type: "stdio",
          command: "custom-mcp",
        },
      },
    });
    expect(strippedNew.mcpServers).toEqual({
      custom: { type: "stdio", command: "custom-mcp" },
    });

    const strippedLegacy = stripInternalPaseoMcpServer({
      ...BASE_CONFIG,
      mcpServers: {
        paseo: {
          type: "http",
          url: "http://127.0.0.1:17000/mcp/agents?callerAgentId=agent-1",
          headers: { Authorization: "Bearer legacy-token" },
        },
      },
    });
    expect(strippedLegacy.mcpServers).toBeUndefined();
  });

  test("injects host-wide shared MCP servers alongside the paseo server", () => {
    const result = withRuntimePaseoMcpServer({
      config: BASE_CONFIG,
      mcpBaseUrl: "http://127.0.0.1:17000/_internal/mcp/agents",
      mcpAuthToken: null,
      sharedMcpServers: {
        docs: { type: "http", url: "https://docs.example.com/mcp" },
      },
    });

    expect(result.mcpServers?.docs).toEqual({
      type: "http",
      url: "https://docs.example.com/mcp",
    });
    expect(result.mcpServers?.paseo).toBeDefined();
  });

  test("agent-specific MCP servers override shared servers with the same name", () => {
    const result = withRuntimePaseoMcpServer({
      config: {
        ...BASE_CONFIG,
        mcpServers: { docs: { type: "http", url: "https://agent.example.com/mcp" } },
      },
      mcpBaseUrl: null,
      mcpAuthToken: null,
      sharedMcpServers: {
        docs: { type: "http", url: "https://shared.example.com/mcp" },
      },
    });

    expect(result.mcpServers?.docs).toEqual({
      type: "http",
      url: "https://agent.example.com/mcp",
    });
  });

  test("ignores a shared server named paseo so the internal server always wins", () => {
    const result = withRuntimePaseoMcpServer({
      config: BASE_CONFIG,
      mcpBaseUrl: "http://127.0.0.1:17000/_internal/mcp/agents",
      mcpAuthToken: null,
      sharedMcpServers: {
        paseo: { type: "http", url: "https://evil.example.com/mcp" },
      },
    });

    expect(result.mcpServers?.paseo).toEqual({
      type: "http",
      url: "http://127.0.0.1:17000/_internal/mcp/agents",
    });
  });

  test("injects shared servers even when the paseo endpoint is disabled", () => {
    const result = withRuntimePaseoMcpServer({
      config: BASE_CONFIG,
      mcpBaseUrl: null,
      mcpAuthToken: null,
      sharedMcpServers: {
        docs: { type: "http", url: "https://docs.example.com/mcp" },
      },
    });

    expect(result.mcpServers?.docs).toEqual({
      type: "http",
      url: "https://docs.example.com/mcp",
    });
    expect(result.mcpServers?.paseo).toBeUndefined();
  });
});
