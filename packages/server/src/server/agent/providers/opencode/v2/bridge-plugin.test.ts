import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";

import plugin, {
  budgetToolSurface,
  repairRequestToolSchemas,
  repairUnresolvableSchemaRefs,
  scopeCompactionMessages,
} from "./bridge-plugin.mjs";

const phraseA = "frase só do chat A";
const phraseB = "acesso Tailscale obrigatório";
const historyA = [{ id: "a1", type: "compaction", status: "completed", summary: phraseA }];
const historyB = [{ id: "b1", type: "user", text: phraseB }];

describe("OpenCode compaction scope", () => {
  test("a swapped compaction request is replaced with this session's history", () => {
    const scopedA = scopeCompactionMessages(
      "ses_A",
      [{ id: "b1", type: "user", text: phraseB, sessionID: "ses_B" }],
      historyA,
    );
    expect(JSON.stringify(scopedA)).toContain(phraseA);
    expect(JSON.stringify(scopedA)).not.toContain(phraseB);

    const scopedB = scopeCompactionMessages("ses_B", historyA, historyB);
    expect(JSON.stringify(scopedB)).toContain(phraseB);
    expect(JSON.stringify(scopedB)).not.toContain(phraseA);
    expect(
      scopeCompactionMessages(
        "ses_A",
        [{ id: "b1", type: "user", text: phraseB, sessionID: "ses_B" }],
        historyA,
      ),
    ).toEqual(scopedA);
  });

  test("replacement messages carry content as text parts, not a raw string", () => {
    const scoped = scopeCompactionMessages("ses_A", [], historyA);
    expect(scoped).toEqual([
      {
        id: "a1",
        role: "user",
        content: [{ type: "text", text: phraseA }],
      },
    ]);
  });

  test("the compaction hook reads the canonical history for the session being compacted", async () => {
    const hooks = new Map<string, (input: { sessionID: string; messages: unknown[] }) => unknown>();
    const dispose = await plugin.setup({
      options: {},
      tool: {
        transform: async () => ({ dispose: async () => undefined }),
      },
      session: {
        hook: async (
          name: string,
          fn: (input: { sessionID: string; messages: unknown[] }) => unknown,
        ) => {
          hooks.set(name, fn);
          return { dispose: async () => undefined };
        },
        context: async ({ sessionID }: { sessionID: string }) =>
          sessionID === "ses_A" ? historyA : historyB,
        get: async () => {
          throw new Error("unbound");
        },
      },
    });

    const chatA = { sessionID: "ses_A", messages: [{ id: "b1", type: "user", text: phraseB }] };
    await hooks.get("compaction")?.(chatA);
    expect(JSON.stringify(chatA.messages)).toContain(phraseA);
    expect(JSON.stringify(chatA.messages)).not.toContain(phraseB);

    const chatB = {
      sessionID: "ses_B",
      messages: [{ id: "a1", type: "compaction", summary: phraseA }],
    };
    await hooks.get("compaction")?.(chatB);
    expect(JSON.stringify(chatB.messages)).toContain(phraseB);
    expect(JSON.stringify(chatB.messages)).not.toContain(phraseA);

    const again = { sessionID: "ses_A", messages: [{ id: "b1", type: "user", text: phraseB }] };
    await hooks.get("compaction")?.(again);
    expect(again.messages).toEqual(chatA.messages);

    await dispose();
  });
});

describe("OpenCode cursor rules hook", () => {
  const roots = new Set<string>();

  afterAll(async () => {
    await Promise.all([...roots].map((root) => rm(root, { recursive: true, force: true })));
  });

  test("attaches a nested rule when the request already read a file in that directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "paseo-cursor-rules-hook-"));
    roots.add(root);
    await writeFile(join(root, ".git"), "gitdir: /unused\n");
    const ruleDirectory = join(root, "packages", "server", ".cursor", "rules");
    await mkdir(ruleDirectory, { recursive: true });
    await writeFile(
      join(ruleDirectory, "server.mdc"),
      "---\nalwaysApply: true\n---\nSERVER_FROM_HOOK\n",
    );
    const hooks: Array<
      (input: {
        sessionID: string;
        messages: unknown[];
        tools: Record<string, unknown>;
      }) => Promise<void>
    > = [];
    await plugin.setup({
      options: {},
      tool: { transform: async () => ({ dispose: async () => undefined }) },
      session: {
        hook: async (
          name: string,
          fn: (input: {
            sessionID: string;
            messages: unknown[];
            tools: Record<string, unknown>;
          }) => Promise<void>,
        ) => {
          if (name === "context") hooks.push(fn);
          return { dispose: async () => undefined };
        },
        context: async () => [],
        get: async () => ({ location: { directory: root } }),
      },
    });
    const messages = [
      {
        role: "assistant",
        parts: [
          { type: "tool", name: "read", state: { input: { path: "packages/server/src/a.ts" } } },
        ],
      },
    ];
    for (const hook of hooks) await hook({ sessionID: "ses", messages, tools: {} });
    expect(JSON.stringify(messages)).toContain("SERVER_FROM_HOOK");
  });
});

describe("OpenCode tool budget", () => {
  function surface(names: string[]): Record<string, unknown> {
    return Object.fromEntries(names.map((name) => [name, { description: name }]));
  }

  test("leaves a request that already fits untouched", () => {
    const tools = surface(["read", "bash", "kabum_search", "kabum_details", "paseo_list_agents"]);

    const result = budgetToolSurface({ tools, maxTools: 128 });

    expect(result.removed).toEqual([]);
    expect(result.hiddenServers).toEqual([]);
    expect(Object.keys(tools)).toHaveLength(5);
  });

  test("does nothing when the model has no known ceiling", () => {
    const tools = surface(["read", "kabum_search", "paseo_list_agents"]);

    const result = budgetToolSurface({ tools, maxTools: undefined });

    expect(result.removed).toEqual([]);
    expect(Object.keys(tools)).toHaveLength(3);
  });

  test("drops the largest MCP surface first and keeps OpenCode builtins", () => {
    const tools = surface([
      "read",
      "bash",
      "kabum_a",
      "kabum_b",
      "kabum_c",
      "hutch_a",
      "hutch_b",
      "shopee_a",
      "paseo_list_agents",
    ]);

    const result = budgetToolSurface({ tools, maxTools: 4 });

    expect(result.hiddenServers).toEqual(["kabum", "hutch"]);
    expect(Object.keys(tools).sort()).toEqual(["bash", "paseo_list_agents", "read", "shopee_a"]);
  });

  test("never drops a server halfway and spares the Paseo catalog until last", () => {
    const tools = surface([
      "read",
      "kabum_search",
      "kabum_details",
      "paseo_list_agents",
      "paseo_create_agent",
      "paseo_list_hosts",
    ]);

    const result = budgetToolSurface({ tools, maxTools: 4 });

    expect(result.hiddenServers).toEqual(["kabum"]);
    expect(result.kept).toBe(4);
    expect(Object.keys(tools).sort()).toEqual([
      "paseo_create_agent",
      "paseo_list_agents",
      "paseo_list_hosts",
      "read",
    ]);
  });

  test("drops the Paseo catalog only when the MCP surfaces are not enough", () => {
    const tools = surface([
      "read",
      "kabum_search",
      "paseo_list_agents",
      "paseo_create_agent",
      "paseo_list_hosts",
    ]);

    const result = budgetToolSurface({ tools, maxTools: 2 });

    expect(result.hiddenServers).toEqual(["kabum", "paseo"]);
    expect(Object.keys(tools)).toEqual(["read"]);
  });

  test("keeps the structured-output tool under any ceiling", () => {
    const tools = surface(["paseo_structured_output", "kabum_search", "hutch_query"]);

    const result = budgetToolSurface({ tools, maxTools: 1 });

    expect(result.removed).toEqual(["hutch_query", "kabum_search"]);
    expect(Object.keys(tools)).toEqual(["paseo_structured_output"]);
  });
});

describe("OpenCode tool schema refs", () => {
  test("drops a local $ref whose $defs were split off the tool schema", () => {
    const schema = {
      type: "object",
      properties: { params: { $ref: "#/$defs/AddRouteParams" } },
      required: ["params"],
      additionalProperties: false,
      $schema: "http://json-schema.org/draft-07/schema#",
    };

    repairUnresolvableSchemaRefs(schema);

    expect(schema.properties.params).toEqual({});
    expect(JSON.stringify(schema)).not.toContain("$ref");
  });

  test("leaves a $ref that resolves inside the same schema", () => {
    const schema = {
      type: "object",
      properties: { params: { $ref: "#/$defs/AddRouteParams" } },
      $defs: {
        AddRouteParams: { type: "object", properties: { destination: { type: "string" } } },
      },
    };

    repairUnresolvableSchemaRefs(schema);

    expect(schema.properties.params).toEqual({ $ref: "#/$defs/AddRouteParams" });
  });

  test("walks a cyclic schema once", () => {
    const schema: { type: string; properties?: Record<string, unknown> } = { type: "object" };
    schema.properties = { self: schema, params: { $ref: "#/$defs/Missing" } };

    repairUnresolvableSchemaRefs(schema);

    expect(schema.properties.params).toEqual({});
    expect(schema.properties.self).toBe(schema);
  });

  test("the model-request hooks repair tool inputs and leave a resolvable schema alone", async () => {
    const tools = {
      "agent-collab_hetzner-cloud_add_route": {
        description: "Add a route to a private network.",
        input: {
          type: "object",
          properties: { params: { $ref: "#/$defs/AddRouteParams", description: "route" } },
          required: ["params"],
        },
      },
      read: {
        description: "read",
        input: {
          type: "object",
          properties: { path: { $ref: "#/$defs/Path" } },
          $defs: { Path: { type: "string" } },
        },
      },
    };
    const hooks = new Map<
      string,
      (input: { sessionID: string; messages: unknown[]; tools: typeof tools }) => Promise<void>
    >();
    await plugin.setup({
      options: {},
      tool: { transform: async () => ({ dispose: async () => undefined }) },
      session: {
        hook: async (
          name: string,
          fn: (input: {
            sessionID: string;
            messages: unknown[];
            tools: typeof tools;
          }) => Promise<void>,
        ) => {
          hooks.set(name, fn);
          return { dispose: async () => undefined };
        },
        context: async () => [],
        get: async () => {
          throw new Error("unbound");
        },
      },
    });

    for (const name of ["context", "compaction", "generate"]) {
      const input = { sessionID: "ses", messages: [], tools: structuredClone(tools) };
      await hooks.get(name)?.(input);
      expect(input.tools["agent-collab_hetzner-cloud_add_route"].input.properties.params).toEqual({
        description: "route",
      });
      expect(input.tools.read.input.properties.path).toEqual({ $ref: "#/$defs/Path" });
    }
  });

  test("repairRequestToolSchemas ignores a request with no tool map", () => {
    expect(() => repairRequestToolSchemas(undefined)).not.toThrow();
    expect(() =>
      repairRequestToolSchemas({ tools: { read: { description: "read" } } }),
    ).not.toThrow();
  });
});
