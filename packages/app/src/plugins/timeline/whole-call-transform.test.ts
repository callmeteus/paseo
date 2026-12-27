import { expect, test, vi } from "vitest";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import type { InstalledPluginTimelineItem, TimelineItemTransform } from "./model";
import { wrapTransformForWholeToolCalls } from "./whole-call-transform";

// The host runtime is the platform boundary (Expo modules); only its client lookup matters here.
const fetchToolCallDetail = vi.fn();
vi.mock("@/runtime/host-runtime", () => ({
  getHostRuntimeStore: () => ({ getClient: () => ({ fetchToolCallDetail }) }),
}));

const todoCall = (output: unknown, detailPreview?: boolean): AgentTimelineItem => ({
  type: "tool_call",
  callId: "todo-1",
  name: "todo",
  status: "completed",
  error: null,
  detail: { type: "unknown", input: {}, output },
  ...(detailPreview ? { detailPreview } : {}),
});

// A task list plugin, like plugin-examples/timeline-items, that renders the tool's output.
const seen: unknown[] = [];
const taskPlugin: TimelineItemTransform = ({ item }) => {
  if (item.type !== "tool_call" || item.name !== "todo") return undefined;
  seen.push(item.detail.type === "unknown" ? item.detail.output : null);
  const card: InstalledPluginTimelineItem = {
    type: "plugin",
    id: "tasks",
    pluginId: "tasks",
    kind: "task-list",
    version: 1,
    data: { output: item.detail.type === "unknown" ? (item.detail.output as never) : null },
  };
  return [card];
};

test("a plugin that claims a previewed call renders only once the whole call arrives", async () => {
  const whole = { todos: Array.from({ length: 300 }, (_, id) => ({ id, text: `task ${id}` })) };
  fetchToolCallDetail.mockResolvedValue({
    requestId: "r",
    agentId: "agent-1",
    callId: "todo-1",
    detail: { type: "unknown", input: {}, output: whole },
    error: null,
  });
  const wrapped = wrapTransformForWholeToolCalls(taskPlugin, {
    serverId: "server-1",
    agentId: "agent-1",
  });
  const input = {
    item: todoCall({ todos: "cut…" }, true),
    phase: "complete" as const,
    sourceId: "s",
  };

  // The preview is claimed, so the default row shows while the whole call is fetched.
  expect(wrapped(input)).toBeUndefined();
  await vi.waitFor(() => expect(fetchToolCallDetail).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(wrapped(input)?.[0]?.data).toEqual({ output: whole }));
  expect(seen.at(-1)).toEqual(whole);

  // A call no plugin claims is never fetched.
  const other: AgentTimelineItem = {
    type: "tool_call",
    callId: "bash-1",
    name: "Bash",
    status: "completed",
    error: null,
    detail: { type: "unknown", input: {}, output: "x" },
    detailPreview: true,
  };
  expect(wrapped({ ...input, item: other })).toBeUndefined();
  expect(fetchToolCallDetail).toHaveBeenCalledTimes(1);
});
