import type { AgentTimelineItem, ToolCallDetail } from "./agent-sdk-types.js";
import type { JsonValue } from "@getpaseo/protocol/agent-types";
import { PluginIdSchema } from "@getpaseo/protocol/plugin-config";

export const PLUGIN_TIMELINE_DATA_MAX_BYTES = 64 * 1024;

// One timeline fetch sends its entries in one WebSocket message, so every item must stay small.
// Budgets count UTF-16 units plus a fixed cost per node; neither is exact JSON bytes. They bound
// long strings and long arrays, not wide objects (every entry is kept) or multi-byte text.
const TOOL_CALL_BUDGET = 64 * 1024;
const ITEM_BUDGET = 256 * 1024;
const NODE_COST = 8;
const MARKER_COST = 32;
// Ids, names, paths and queries stay whole, so an item keeps its identity across passes.
const SHORT_STRING = 1024;
const MAX_DEPTH = 64;

// The app registers renderer kinds under the plugin ID rule, so stored kinds must use that format.
export function assertPluginTimelineKind(kind: string): void {
  if (!PluginIdSchema.safeParse(kind).success) {
    throw new Error(
      `Plugin timeline item kind must start with a lowercase letter and contain only lowercase letters, digits, and dashes: ${JSON.stringify(kind)}`,
    );
  }
}

export function assertPluginTimelineDataSize(data: JsonValue): void {
  const serializedBytes = Buffer.byteLength(JSON.stringify(data), "utf8");
  if (serializedBytes > PLUGIN_TIMELINE_DATA_MAX_BYTES) {
    throw new Error(`Plugin timeline item data exceeds ${PLUGIN_TIMELINE_DATA_MAX_BYTES} bytes`);
  }
}

/** A sliced string can keep the entire provider output alive. Copy only the retained UTF-16
 * units, including an unmatched surrogate at the existing character limit. */
function retainTextPrefix(text: string, length: number): string {
  return Buffer.from(text.slice(0, length), "utf16le").toString("utf16le");
}

function formatSize(units: number): string {
  if (units < 1024) return `${units} B`;
  if (units < 1024 * 1024) return `${(units / 1024).toFixed(1)} KB`;
  return `${(units / (1024 * 1024)).toFixed(1)} MB`;
}

function truncatedMarker(units: number): string {
  return `…[truncated ${formatSize(units)}]`;
}

interface ItemSize {
  nodeCost: number;
  stringLengths: number[];
  tooDeep: boolean;
}

function measure(value: unknown, depth: number, size: ItemSize): void {
  size.nodeCost += NODE_COST;
  if (depth > MAX_DEPTH) {
    size.tooDeep = true;
  } else if (typeof value === "string") {
    size.stringLengths.push(value.length);
  } else if (Array.isArray(value)) {
    for (const element of value) measure(element, depth + 1, size);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      size.nodeCost += key.length;
      measure(child, depth + 1, size);
    }
  }
}

/** The largest per-string length that keeps all strings, once cut, within `available`. */
function findStringCap(lengths: readonly number[], available: number): number {
  let low = 0;
  let high = 0;
  for (const length of lengths) high = Math.max(high, length);
  while (low < high) {
    const cap = Math.ceil((low + high) / 2);
    let total = 0;
    for (const length of lengths) total += Math.min(length, cap);
    if (total <= available) low = cap;
    else high = cap - 1;
  }
  return low;
}

interface CutState {
  stringCap: number;
  remaining: number;
}

function cutString(text: string, cap: number): string {
  if (text.length <= cap) return text;
  // A partial data URL is useless to every reader, so drop it whole.
  if (text.startsWith("data:")) return truncatedMarker(text.length);
  return retainTextPrefix(text, cap) + truncatedMarker(text.length - cap);
}

function cut(value: unknown, depth: number, state: CutState): unknown {
  state.remaining -= NODE_COST;
  if (depth > MAX_DEPTH) return "…[truncated]";
  if (typeof value === "string") {
    const text = cutString(value, state.stringCap);
    state.remaining -= text.length;
    return text;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const output: unknown[] = [];
    for (const element of value) {
      const remainingBefore = state.remaining;
      const next = cut(element, depth + 1, state);
      if (state.remaining < 0) {
        // Drop this and later elements. A marker element would break typed arrays.
        state.remaining = remainingBefore;
        changed = true;
        break;
      }
      changed ||= next !== element;
      output.push(next);
    }
    return changed ? output : value;
  }
  if (typeof value === "object" && value !== null) {
    let changed = false;
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      state.remaining -= key.length;
      const next = cut(child, depth + 1, state);
      changed ||= next !== child;
      output[key] = next;
    }
    return changed ? output : value;
  }
  return value;
}

/** Returns the item itself when it fits its budget; otherwise a copy with its largest strings cut. */
export function limitAgentTimelineItemContent(item: AgentTimelineItem): AgentTimelineItem {
  const budget = item.type === "tool_call" ? TOOL_CALL_BUDGET : ITEM_BUDGET;
  const size: ItemSize = { nodeCost: 0, stringLengths: [], tooDeep: false };
  measure(item, 0, size);
  let stringTotal = 0;
  for (const length of size.stringLengths) stringTotal += length;
  if (!size.tooDeep && size.nodeCost + stringTotal <= budget) return item;

  // Strings get what structure leaves, but at least half the budget, less a margin for JSON
  // escaping. Arrays drop the elements that do not fit, which bounds items whose short strings
  // or structure alone are too big.
  const markerCost =
    MARKER_COST * size.stringLengths.filter((length) => length > SHORT_STRING).length;
  const available = (budget * 15) / 16 - Math.min(size.nodeCost, budget / 2) - markerCost;
  const stringCap = Math.max(SHORT_STRING, findStringCap(size.stringLengths, available));
  return cut(item, 0, { stringCap, remaining: budget }) as AgentTimelineItem;
}

/** Characters each output field keeps when a timeline page sends a tool call as a preview. */
export const TOOL_CALL_PREVIEW_CHARS = 1_000;
// An `unknown` output (MCP results) keeps this much JSON, cut by the same rules as an item.
const TOOL_CALL_PREVIEW_VALUE_BUDGET = 2 * 1024;

interface PreviewState {
  cut: boolean;
}

function previewString(text: string | undefined, state: PreviewState): string | undefined {
  if (text === undefined || text.length <= TOOL_CALL_PREVIEW_CHARS) return text;
  state.cut = true;
  return cutString(text, TOOL_CALL_PREVIEW_CHARS);
}

function previewValue(value: unknown, state: PreviewState): unknown {
  const size: ItemSize = { nodeCost: 0, stringLengths: [], tooDeep: false };
  measure(value, 0, size);
  let stringTotal = 0;
  for (const length of size.stringLengths) stringTotal += length;
  if (!size.tooDeep && size.nodeCost + stringTotal <= TOOL_CALL_PREVIEW_VALUE_BUDGET) return value;
  state.cut = true;
  const stringCap = Math.max(
    TOOL_CALL_PREVIEW_CHARS / 4,
    findStringCap(size.stringLengths, TOOL_CALL_PREVIEW_VALUE_BUDGET / 2),
  );
  return cut(value, 0, { stringCap, remaining: TOOL_CALL_PREVIEW_VALUE_BUDGET });
}

function previewDetail(detail: ToolCallDetail, state: PreviewState): ToolCallDetail {
  switch (detail.type) {
    case "shell":
      return { ...detail, output: previewString(detail.output, state) };
    case "read":
      return { ...detail, content: previewString(detail.content, state) };
    case "write":
      return { ...detail, content: previewString(detail.content, state) };
    case "edit":
      // `unifiedDiff` stays whole: the "+N -M" counters of collapsed groups and turns read it.
      return {
        ...detail,
        oldString: previewString(detail.oldString, state),
        newString: previewString(detail.newString, state),
      };
    case "plain_text":
      return { ...detail, text: previewString(detail.text, state) };
    case "search":
      return { ...detail, content: previewString(detail.content, state) };
    case "fetch":
      return { ...detail, result: previewString(detail.result, state) };
    case "sub_agent":
      return { ...detail, log: previewString(detail.log, state) };
    case "worktree_setup":
      return {
        ...detail,
        log: previewString(detail.log, state) ?? "",
        commands: detail.commands.map((command) => ({
          ...command,
          log: previewString(command.log, state) ?? "",
        })),
      };
    case "unknown":
      return { ...detail, output: previewValue(detail.output, state) };
    default:
      return detail;
  }
}

/**
 * Cuts the output fields of a tool call to a short preview for a timeline page, and marks the
 * row `detailPreview` so the app fetches the full call when the user opens it. Inputs (commands,
 * paths, queries, arguments) stay whole because collapsed summaries and the todo panel read them.
 *
 * Measured on a 13-turn chat: of a 62 MB page, 44 MB was one 28 KB MCP App HTML repeated on
 * 1,498 calls (`metadata.mcpAppHtml`), 5 MB their app results, and most of the rest file contents
 * and edit strings. Collapsed rows show none of it.
 *
 * Returns the item itself when nothing was cut.
 */
export function previewToolCallForPage(item: AgentTimelineItem): AgentTimelineItem {
  if (item.type !== "tool_call") return item;
  const state: PreviewState = { cut: false };
  const detail = previewDetail(item.detail, state);
  const metadata = previewMetadata(item.metadata, state);
  if (!state.cut) return item;
  return { ...item, detail, ...(metadata ? { metadata } : {}), detailPreview: true };
}

// Rendered only when the call is opened, and the same app HTML repeats on every call of its tool.
const OPENED_ONLY_METADATA_KEYS = ["mcpAppHtml", "mcpAppResult"] as const;

function previewMetadata(
  metadata: Record<string, unknown> | undefined,
  state: PreviewState,
): Record<string, unknown> | undefined {
  if (!metadata || !OPENED_ONLY_METADATA_KEYS.some((key) => key in metadata)) return metadata;
  state.cut = true;
  const kept = { ...metadata };
  for (const key of OPENED_ONLY_METADATA_KEYS) delete kept[key];
  return kept;
}
