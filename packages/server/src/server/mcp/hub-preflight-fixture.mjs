/* eslint-disable paseo/no-sync-io -- records the fixture cwd once, before the MCP event loop */
import { writeFileSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

writeFileSync(process.argv[2], process.cwd());
if (process.env.PREFLIGHT_MARK !== "present") {
  process.exit(1);
}
const server = new Server({ name: "fixture", version: "0.0.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{ name: "alpha", inputSchema: { type: "object" } }],
}));
await server.connect(new StdioServerTransport());
