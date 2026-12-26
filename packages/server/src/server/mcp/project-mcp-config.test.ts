import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { rmSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  findCursorMcpServer,
  readCursorUserMcpServers,
  readProjectMcpConfigs,
} from "./project-mcp-config";

describe("readProjectMcpConfigs", () => {
  it("reads Cursor's project MCP servers with ${workspaceFolder} resolved", () => {
    const root = mkdtempSync(path.join(tmpdir(), "paseo-cursor-mcp-"));
    try {
      mkdirSync(path.join(root, ".cursor"));
      writeFileSync(
        path.join(root, ".cursor", "mcp.json"),
        JSON.stringify({
          mcpServers: {
            demo: {
              type: "stdio",
              command: "bash",
              args: ["${workspaceFolder}/scripts/run.sh"],
            },
          },
        }),
      );
      expect(readProjectMcpConfigs(root)).toEqual({
        demo: { type: "stdio", command: "bash", args: [path.join(root, "scripts/run.sh")] },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns nothing when the project has no Cursor MCP config", () => {
    const root = mkdtempSync(path.join(tmpdir(), "paseo-no-mcp-"));
    try {
      expect(readProjectMcpConfigs(root)).toEqual({});
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("findCursorMcpServer", () => {
  it("reads a user-level server and lets the project file win the same name", () => {
    const root = mkdtempSync(path.join(tmpdir(), "paseo-cursor-user-mcp-"));
    const userFile = path.join(root, "user-mcp.json");
    const project = path.join(root, "project");
    try {
      mkdirSync(path.join(project, ".cursor"), { recursive: true });
      writeFileSync(
        userFile,
        JSON.stringify({
          mcpServers: {
            luckymaker: { type: "stdio", command: "user-bin" },
            other: { type: "stdio", command: "other-bin" },
          },
        }),
      );
      writeFileSync(
        path.join(project, ".cursor", "mcp.json"),
        JSON.stringify({
          mcpServers: { luckymaker: { type: "stdio", command: "project-bin" } },
        }),
      );

      expect(findCursorMcpServer(project, "luckymaker", userFile)).toEqual({
        type: "stdio",
        command: "project-bin",
      });
      expect(findCursorMcpServer(project, "other", userFile)).toEqual({
        type: "stdio",
        command: "other-bin",
      });
      expect(findCursorMcpServer(project, "missing", userFile)).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("readCursorUserMcpServers", () => {
  it("returns the stdio servers Cursor would run itself, minus disabled and interpolated ones", () => {
    const root = mkdtempSync(path.join(tmpdir(), "paseo-cursor-user-shim-"));
    const userFile = path.join(root, "mcp.json");
    const projectDataDir = path.join(root, "project-data");
    try {
      mkdirSync(projectDataDir);
      writeFileSync(
        userFile,
        JSON.stringify({
          mcpServers: {
            "luckymaker-prod": { type: "stdio", command: "bash", args: ["run.sh"] },
            untyped: { command: "node", args: ["server.js"], cwd: "/srv" },
            oauth: { type: "http", url: "https://mcp.example.com" },
            disabled: { type: "stdio", command: "off" },
            interpolated: { type: "stdio", command: "x", env: { TOKEN: "${env:TOKEN}" } },
            "env-file": { type: "stdio", command: "y", envFile: ".env" },
          },
        }),
      );
      writeFileSync(path.join(projectDataDir, "mcp-disabled.json"), JSON.stringify(["disabled"]));

      expect(readCursorUserMcpServers(root, { userConfigFile: userFile, projectDataDir })).toEqual({
        "luckymaker-prod": { type: "stdio", command: "bash", args: ["run.sh"] },
        untyped: { type: "stdio", command: "node", args: ["server.js"], cwd: "/srv" },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
