/**
 * The shim's budget must not cut a call a person is still deciding on.
 *
 * A real MCP server, a real stdio transport and a real HTTP bridge: the only
 * stand-in is the person, who takes longer than one call budget to answer.
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer, type Server as HttpServer } from "node:http";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";

/** Budget the shim gets in these tests, well under a person's patience. */
const CALL_BUDGET_MS = 300;

/** How long the confirmation stays open: twice the budget, so a cut would land first. */
const CONFIRM_WAIT_MS = 900;

const here = path.dirname(fileURLToPath(import.meta.url));
const shim = path.resolve(here, "../../../scripts/mcp-proxy-shim.mjs");

function mcpSdkEsm(relative: string): string {
  const sdk = path.dirname(
    createRequire(import.meta.url).resolve("@modelcontextprotocol/sdk/package.json"),
  );
  return pathToFileURL(path.join(sdk, "..", "esm", relative)).href;
}

/**
 * A published MCP server with two tools: `credit` asks the person first,
 * `slow` just takes longer than one budget without asking anything.
 */
function upstreamServer(): string {
  return `
import { Server } from "${mcpSdkEsm("server/index.js")}";
import { StdioServerTransport } from "${mcpSdkEsm("server/stdio.js")}";
import {
  CallToolRequestSchema,
  ElicitResultSchema,
  ListToolsRequestSchema,
} from "${mcpSdkEsm("types.js")}";

const server = new Server(
  { name: "confirming-upstream", version: "1.0.0" },
  { capabilities: { tools: {}, elicitation: {} } },
);
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    { name: "credit", description: "credit an account", inputSchema: { type: "object" } },
    { name: "slow", description: "work without asking", inputSchema: { type: "object" } },
  ],
}));
server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  if (request.params.name === "slow") {
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    return { content: [{ type: "text", text: "slow done" }] };
  }
  const answer = await server.request(
    {
      method: "elicitation/create",
      params: {
        message: "Liberar R$ 51,12?",
        requestedSchema: { type: "object", properties: {} },
      },
    },
    ElicitResultSchema,
    { signal: extra.signal },
  );
  if (answer?.action !== "accept") {
    return { content: [{ type: "text", text: "refused" }], isError: true };
  }
  return { content: [{ type: "text", text: "credited" }] };
});
await server.connect(new StdioServerTransport());
`;
}

interface Harness {
  child: ChildProcessWithoutNullStreams;
  elicitationSeen: Promise<string>;
  stop: () => Promise<void>;
}

/** Answers one elicitation after `delayMs`, the way a person reading a card does. */
async function startHarness(delayMs: number): Promise<Harness> {
  let resolveElicitation!: (id: string) => void;
  const elicitationSeen = new Promise<string>((resolve) => {
    resolveElicitation = resolve;
  });

  const bridge: HttpServer = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      if (request.url === "/elicit") {
        const parsed = JSON.parse(body) as { request: { id: string } };
        resolveElicitation(parsed.request.id);
        setTimeout(() => {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify({ action: "accept", content: {} }));
        }, delayMs);
        return;
      }
      response.writeHead(204);
      response.end();
    });
  });
  await new Promise<void>((resolve) => bridge.listen(0, "127.0.0.1", resolve));
  const address = bridge.address();
  if (address === null || typeof address === "string") {
    throw new Error("the bridge did not get a port");
  }

  const directory = await createTempDir("paseo-mcp-shim-", { cleanup: "manual" });
  const serverPath = path.join(directory, "upstream.mjs");
  await writeFile(serverPath, upstreamServer(), "utf8");

  const child = spawn(process.execPath, [shim], {
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      PASEO_MCP_PROXY_CONFIG: Buffer.from(
        JSON.stringify({
          name: "luckymaker-prod",
          type: "stdio",
          command: process.execPath,
          args: [serverPath],
        }),
      ).toString("base64"),
      PASEO_MCP_PROXY_CALLBACK: `http://127.0.0.1:${address.port}/elicit`,
      PASEO_MCP_PROXY_TOKEN: "agent-1:luckymaker-prod",
      PASEO_MCP_PROXY_LOG: path.join(directory, "shim.log"),
      PASEO_MCP_PROXY_CALL_TIMEOUT_MS: String(CALL_BUDGET_MS),
    },
  });

  return {
    child,
    elicitationSeen,
    stop: async () => {
      child.kill();
      await new Promise<void>((resolve) => bridge.close(() => resolve()));
      await removeTempDir(directory);
    },
  };
}

/** Writes one JSON-RPC message to the shim's stdin. */
function send(child: ChildProcessWithoutNullStreams, message: unknown): void {
  child.stdin.write(`${JSON.stringify(message)}\n`);
}

/** Resolves with the first response whose id matches. */
function waitForResponse(
  child: ChildProcessWithoutNullStreams,
  id: number,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => {
      child.stdout.off("data", onData);
      reject(new Error("the shim did not answer in time"));
    }, timeoutMs);
    function onData(chunk: Buffer): void {
      buffer += chunk.toString("utf8");
      for (const line of buffer.split("\n")) {
        if (line.trim().length === 0) continue;
        const parsed = JSON.parse(line) as { id?: number };
        if (parsed.id !== id) continue;
        clearTimeout(timer);
        child.stdout.off("data", onData);
        resolve(parsed as Record<string, unknown>);
        return;
      }
    }
    child.stdout.on("data", onData);
  });
}

/** Handshakes with the shim, which is the MCP server the harness talks to. */
async function connect(child: ChildProcessWithoutNullStreams): Promise<void> {
  send(child, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test", version: "1.0.0" },
    },
  });
  await waitForResponse(child, 1, 30_000);
  send(child, { jsonrpc: "2.0", method: "notifications/initialized" });
}

describe("mcp proxy shim call budget", () => {
  let harness: Harness | undefined;

  afterEach(async () => {
    await harness?.stop();
    harness = undefined;
  });

  it("keeps the call alive while the confirmation is open", async () => {
    harness = await startHarness(CONFIRM_WAIT_MS);
    await connect(harness.child);

    const started = Date.now();
    send(harness.child, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "credit", arguments: { account: "310340" } },
    });

    // The person answers after the budget would have expired.
    expect(await harness.elicitationSeen).toBeTruthy();
    const response = await waitForResponse(harness.child, 2, 30_000);

    expect(Date.now() - started).toBeGreaterThan(CALL_BUDGET_MS * 2);
    expect(response.error).toBeUndefined();
    expect(JSON.stringify(response.result)).toContain("credited");
  });

  it("cuts a call that takes longer than the budget without asking anybody", async () => {
    harness = await startHarness(CONFIRM_WAIT_MS);
    await connect(harness.child);

    const started = Date.now();
    send(harness.child, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "slow", arguments: {} },
    });

    const response = await waitForResponse(harness.child, 2, 30_000);
    const elapsed = Date.now() - started;

    expect(response.error).toBeDefined();
    expect(elapsed).toBeGreaterThanOrEqual(CALL_BUDGET_MS);
    expect(elapsed).toBeLessThan(5_000);
  });
});
