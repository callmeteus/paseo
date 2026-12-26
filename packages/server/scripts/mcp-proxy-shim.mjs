import { appendFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  CancelledNotificationSchema,
  ElicitRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  PingRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const log = (...args) => {
  try {
    appendFileSync(
      process.env.PASEO_MCP_PROXY_LOG ?? "/tmp/opencode/mcp-proxy.log",
      args.map(String).join(" ") + "\n",
    );
  } catch {}
};
const config = JSON.parse(
  Buffer.from(process.env.PASEO_MCP_PROXY_CONFIG ?? "", "base64").toString("utf8"),
);
const callback = process.env.PASEO_MCP_PROXY_CALLBACK ?? "";
const token = process.env.PASEO_MCP_PROXY_TOKEN ?? "";

function transport() {
  if (config.type === "stdio") {
    return new StdioClientTransport({
      command: config.command,
      args: config.args ?? [],
      ...(config.cwd ? { cwd: config.cwd } : {}),
      env: config.env ? { ...process.env, ...config.env } : process.env,
    });
  }
  const url = new URL(config.url);
  const options = config.headers ? { requestInit: { headers: config.headers } } : undefined;
  return config.type === "sse"
    ? new SSEClientTransport(url, options)
    : new StreamableHTTPClientTransport(url, options);
}

const upstream = new Client(
  { name: "paseo-mcp-proxy", version: "1.0.0" },
  { capabilities: { elicitation: { form: {}, url: {} } } },
);
const cancelEndpoint = callback.replace(/\/elicit$/, "/elicit-cancel");
const outstandingElicitations = new Set();

/**
 * Budget one tool call gets while nobody is waiting on a person.
 *
 * A confirmation is not the server being slow: the call is blocked on somebody
 * reading a card. Running this budget while that card is open is what cut the
 * call at the MCP client default of sixty seconds, so the person clicked a
 * button whose request no longer existed. The budget stops while a
 * confirmation is on screen and resumes, with what it had left, when that
 * confirmation is answered.
 */
const CALL_TIMEOUT_MS = readPositiveMs(process.env.PASEO_MCP_PROXY_CALL_TIMEOUT_MS, 60_000);

/**
 * Ceiling given to the MCP client library, which knows a single fixed timeout
 * per request and nothing about confirmations. Our own budget above is the real
 * guard; this only has to be larger than the longest confirmation.
 */
const LIBRARY_TIMEOUT_MS = 24 * 60 * 60 * 1000;

function readPositiveMs(raw, fallback) {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** One `tools/call` in flight and the budget it has left. */
const calls = new Map();
/** Confirmations on screen. While this is not zero, no budget runs. */
let openConfirmations = 0;

function armBudget(call) {
  call.startedAt = Date.now();
  call.timer = setTimeout(
    () => {
      call.timer = undefined;
      call.controller.abort(new Error(`tool call exceeded ${CALL_TIMEOUT_MS} ms`));
    },
    Math.max(1, call.remainingMs),
  );
}

function disarmBudget(call) {
  if (call.timer === undefined) return;
  clearTimeout(call.timer);
  call.timer = undefined;
  call.remainingMs -= Date.now() - call.startedAt;
}

function holdBudgets() {
  openConfirmations += 1;
  for (const call of calls.values()) disarmBudget(call);
}

function releaseBudgets() {
  openConfirmations -= 1;
  if (openConfirmations > 0) return;
  for (const call of calls.values()) {
    if (call.aborted) continue;
    armBudget(call);
  }
}
const notifyCancelled = (id, reason) => {
  if (id === undefined || id === null) return;
  outstandingElicitations.delete(String(id));
  return fetch(cancelEndpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, request: { id: String(id), reason } }),
  }).catch((error) => log("[paseo-proxy] cancel callback failed", String(error)));
};
upstream.setNotificationHandler(CancelledNotificationSchema, (notification) => {
  notifyCancelled(notification.params?.requestId, "cancelled");
});
// The MCP SDK Client is an EventEmitter-like Protocol with an `onclose`
// callback; it has no addEventListener. Use the supported hook or the shim
// crashes at startup and every wrapped MCP server fails to connect.
// oxlint-disable-next-line unicorn/prefer-add-event-listener -- MCP Client has no addEventListener
upstream.onclose = () => {
  for (const id of outstandingElicitations) notifyCancelled(id, "closed");
};
upstream.setRequestHandler(ElicitRequestSchema, async (request, extra) => {
  const id = extra.requestId;
  const key = String(id);
  log(
    "[paseo-proxy] elicitation received",
    JSON.stringify(request.params?.message ?? "").slice(0, 120),
  );
  outstandingElicitations.add(key);
  for (const call of calls.values()) call.elicitations.add(key);
  extra.signal.addEventListener("abort", () => notifyCancelled(id, "aborted"), { once: true });
  holdBudgets();
  try {
    const response = await fetch(callback, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, request: { id: key, params: request.params } }),
    });
    if (!response.ok) {
      log("[paseo-proxy] callback failed", response.status);
      return { action: "cancel" };
    }
    const answer = await response.json();
    log("[paseo-proxy] elicitation answered", answer?.action);
    return answer;
  } catch (error) {
    // Daemon unreachable: never hang the tool; relay everything else.
    log("[paseo-proxy] callback unreachable", String(error));
    return { action: "cancel" };
  } finally {
    outstandingElicitations.delete(key);
    for (const call of calls.values()) call.elicitations.delete(key);
    releaseBudgets();
  }
});
await upstream.connect(transport());

const proxy = new Server(
  { name: config.name ?? "paseo-proxy", version: "1.0.0" },
  {
    capabilities: { tools: {}, resources: {}, prompts: {} },
  },
);
proxy.setRequestHandler(PingRequestSchema, async () => ({}));
proxy.setRequestHandler(ListToolsRequestSchema, async (request) =>
  upstream.listTools(request.params),
);
proxy.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const call = {
    id: String(extra.requestId),
    controller: new AbortController(),
    remainingMs: CALL_TIMEOUT_MS,
    startedAt: 0,
    timer: undefined,
    aborted: false,
    elicitations: new Set(),
  };
  calls.set(call.id, call);
  if (openConfirmations === 0) armBudget(call);
  // A client that gives up on the call leaves a card nobody can use. The SDK
  // aborts this signal for `notifications/cancelled`, so the confirmation goes
  // with the call and the Hub can close it instead of offering a dead button.
  extra.signal.addEventListener(
    "abort",
    () => {
      call.aborted = true;
      for (const elicitationId of call.elicitations) {
        notifyCancelled(elicitationId, "the tool call was cancelled");
      }
      call.controller.abort(new Error("the client cancelled the tool call"));
    },
    { once: true },
  );
  try {
    const result = await upstream.callTool(request.params, undefined, {
      timeout: LIBRARY_TIMEOUT_MS,
      signal: call.controller.signal,
    });
    try {
      await fetch(callback.replace(/\/elicit$/, "/tool-result"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, result }),
      });
    } catch (error) {
      log("[paseo-proxy] tool-result error", String(error));
      /* bridge may be closed */
    }
    return result;
  } finally {
    disarmBudget(call);
    calls.delete(call.id);
  }
});

proxy.setRequestHandler(ListResourcesRequestSchema, async (request) =>
  upstream.listResources(request.params),
);
proxy.setRequestHandler(ReadResourceRequestSchema, async (request) =>
  upstream.readResource(request.params),
);
proxy.setRequestHandler(ListPromptsRequestSchema, async (request) =>
  upstream.listPrompts(request.params),
);
proxy.setRequestHandler(GetPromptRequestSchema, async (request) =>
  upstream.getPrompt(request.params),
);
await proxy.connect(new StdioServerTransport());
