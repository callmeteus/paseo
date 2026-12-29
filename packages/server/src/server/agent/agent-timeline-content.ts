import type { AgentTimelineItem, ToolCallDetail } from "./agent-sdk-types.js";
import type { JsonValue } from "@getpaseo/protocol/agent-types";
import { PluginIdSchema } from "@getpaseo/protocol/plugin-config";

export const PLUGIN_TIMELINE_DATA_MAX_BYTES = 64 * 1024;

// One timeline fetch sends its entries in one WebSocket message, so every item must stay small.
// Budgets are enforced in real serialized JSON UTF-8 bytes across strings, arrays, objects,
// multi-byte UTF-8 text, and JSON-escaped control characters.
const TOOL_CALL_BUDGET = 64 * 1024;
const ITEM_BUDGET = 256 * 1024;
// Ids, names, paths, queries, and small intact entries stay whole when dropping trailing siblings.
const SHORT_STRING = 1024;
const MAX_DEPTH = 64;
const DEPTH_TRUNCATED_MARKER = "…[truncated]";
export const STREAMED_TEXT_TRUNCATED_MARKER = "…[truncated]";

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
 * units so the original backing string can be collected. */
function retainTextPrefix(text: string, length: number): string {
  return Buffer.from(text.slice(0, length), "utf16le").toString("utf16le");
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function truncatedMarker(bytes: number): string {
  return `…[truncated ${formatSize(bytes)}]`;
}

// Matches any character whose JSON UTF-8 representation is not a single unescaped byte.
// oxlint-disable-next-line no-control-regex
const MULTI_BYTE_OR_ESCAPED_JSON = /[\u0000-\u001f"\\\u0080-\uffff]/;

/** Returns the JSON UTF-8 byte cost of the code unit at `i`. Only a valid surrogate pair returns
 * `4`, so callers advance by `2` code units when the return value is `4` and by `1` otherwise. */
function jsonCodeUnitBytes(code: number, next: number): number {
  if (
    code === 0x22 ||
    code === 0x5c ||
    code === 0x08 ||
    code === 0x0c ||
    code === 0x0a ||
    code === 0x0d ||
    code === 0x09
  ) {
    return 2;
  }
  if (code < 0x20) return 6;
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  if (code >= 0xd800 && code <= 0xdbff) {
    return next >= 0xdc00 && next <= 0xdfff ? 4 : 6;
  }
  if (code >= 0xdc00 && code <= 0xdfff) return 6;
  return 3;
}

function jsonStringContentBytesWithLimit(text: string, limit?: number): number {
  if (limit !== undefined && text.length > limit) return limit + 1;
  if (!MULTI_BYTE_OR_ESCAPED_JSON.test(text)) return text.length;
  let bytes = 0;
  for (let i = 0; i < text.length; ) {
    const charBytes = jsonCodeUnitBytes(text.charCodeAt(i), text.charCodeAt(i + 1));
    bytes += charBytes;
    if (limit !== undefined && bytes > limit) return limit + 1;
    i += charBytes === 4 ? 2 : 1;
  }
  return bytes;
}

/** UTF-8 bytes occupied by `text` inside a JSON string literal, without surrounding quotes. */
export function jsonStringContentBytes(text: string): number {
  return jsonStringContentBytesWithLimit(text);
}

function jsonStringContentBytesUpTo(text: string, limit: number): number {
  return jsonStringContentBytesWithLimit(text, limit);
}

const STREAMED_TEXT_MARKER_CONTENT_BYTES = jsonStringContentBytes(STREAMED_TEXT_TRUNCATED_MARKER);

/** Copies the longest prefix of `text` fitting within `maxBytes` of JSON string content without
 * splitting a surrogate pair. */
function retainTextPrefixByJsonBytes(
  text: string,
  maxBytes: number,
): { text: string; bytes: number } {
  if (maxBytes <= 0) return { text: "", bytes: 0 };
  if (text.length <= maxBytes && !MULTI_BYTE_OR_ESCAPED_JSON.test(text)) {
    return { text, bytes: text.length };
  }
  if (text.length > maxBytes) {
    const candidate = text.slice(0, maxBytes);
    if (!MULTI_BYTE_OR_ESCAPED_JSON.test(candidate)) {
      return { text: retainTextPrefix(candidate, maxBytes), bytes: maxBytes };
    }
  }
  let bytes = 0;
  let end = 0;
  for (let i = 0; i < text.length; ) {
    const charBytes = jsonCodeUnitBytes(text.charCodeAt(i), text.charCodeAt(i + 1));
    if (bytes + charBytes > maxBytes) break;
    const step = charBytes === 4 ? 2 : 1;
    bytes += charBytes;
    end = i + step;
    i += step;
  }
  if (end === text.length) return { text, bytes };
  return { text: retainTextPrefix(text, end), bytes };
}

function isOmittedObjectValue(value: unknown): boolean {
  return value === undefined || typeof value === "function" || typeof value === "symbol";
}

function measureArrayBytesUpTo(value: readonly unknown[], limit: number, depth: number): number {
  let bytes = 2;
  if (bytes > limit) return limit + 1;
  for (let i = 0; i < value.length; i += 1) {
    if (i > 0) bytes += 1;
    if (bytes > limit) return limit + 1;
    bytes += measureJsonBytesUpTo(value[i], limit - bytes, depth + 1);
    if (bytes > limit) return limit + 1;
  }
  return bytes;
}

function measureObjectBytesUpTo(
  record: Record<string, unknown>,
  limit: number,
  depth: number,
): number {
  let bytes = 2;
  if (bytes > limit) return limit + 1;
  let count = 0;
  for (const key in record) {
    if (!Object.hasOwn(record, key)) continue;
    const child = record[key];
    if (isOmittedObjectValue(child)) continue;
    if (count > 0) bytes += 1;
    bytes += 3; // opening quote, closing quote, colon
    if (bytes > limit) return limit + 1;
    bytes += jsonStringContentBytesUpTo(key, limit - bytes);
    if (bytes > limit) return limit + 1;
    bytes += measureJsonBytesUpTo(child, limit - bytes, depth + 1);
    if (bytes > limit) return limit + 1;
    count += 1;
  }
  return bytes;
}

function measureJsonBytesUpTo(value: unknown, limit: number, depth: number): number {
  if (limit < 0 || depth > MAX_DEPTH) return limit + 1;
  if (value === null || value === undefined) return 4;
  if (typeof value === "string") return 2 + jsonStringContentBytesUpTo(value, limit - 2);
  if (typeof value === "boolean") return value ? 4 : 5;
  if (typeof value === "number") return Number.isFinite(value) ? String(value).length : 4;
  if (typeof value !== "object") return 4;
  if (Array.isArray(value)) return measureArrayBytesUpTo(value, limit, depth);
  return measureObjectBytesUpTo(value as Record<string, unknown>, limit, depth);
}

/** The largest per-entry budget cap keeping `sum(min(size, cap)) <= available`. */
function findBudgetCap(sizes: readonly number[], available: number): number {
  let low = 0;
  let high = 0;
  for (const size of sizes) high = Math.max(high, size);
  while (low < high) {
    const cap = Math.ceil((low + high) / 2);
    let total = 0;
    for (const size of sizes) total += Math.min(size, cap);
    if (total <= available) low = cap;
    else high = cap - 1;
  }
  return low;
}

function cutStringToBytes(text: string, maxJsonBytes: number): string {
  if (maxJsonBytes < 2) return "";
  const maxContentBytes = maxJsonBytes - 2;
  const isPlainAscii = !MULTI_BYTE_OR_ESCAPED_JSON.test(text);
  const totalBytes = isPlainAscii ? text.length : jsonStringContentBytes(text);
  if (totalBytes <= maxContentBytes) return text;
  // A partial data URL is useless to every reader, so drop it whole.
  if (text.startsWith("data:")) {
    const marker = truncatedMarker(totalBytes);
    return jsonStringContentBytes(marker) <= maxContentBytes ? marker : "";
  }
  let marker = truncatedMarker(totalBytes);
  let prefixBudget = maxContentBytes - jsonStringContentBytes(marker);
  if (prefixBudget < 0) {
    return STREAMED_TEXT_MARKER_CONTENT_BYTES <= maxContentBytes
      ? STREAMED_TEXT_TRUNCATED_MARKER
      : "";
  }
  let prefix: string;
  let keptBytes: number;
  if (isPlainAscii) {
    prefix = retainTextPrefix(text, prefixBudget);
    keptBytes = prefix.length;
  } else {
    ({ text: prefix, bytes: keptBytes } = retainTextPrefixByJsonBytes(text, prefixBudget));
  }
  marker = truncatedMarker(Math.max(0, totalBytes - keptBytes));
  while (keptBytes + jsonStringContentBytes(marker) > maxContentBytes && prefix.length > 0) {
    prefixBudget = Math.max(0, maxContentBytes - jsonStringContentBytes(marker));
    if (isPlainAscii) {
      prefix = retainTextPrefix(prefix, prefixBudget);
      keptBytes = prefix.length;
    } else {
      ({ text: prefix, bytes: keptBytes } = retainTextPrefixByJsonBytes(prefix, prefixBudget));
    }
    marker = truncatedMarker(Math.max(0, totalBytes - keptBytes));
  }
  if (keptBytes + jsonStringContentBytes(marker) > maxContentBytes) return "";
  return prefix + marker;
}

/** Shared per-entry retention rule for arrays and wide objects: keep intact entries that fit,
 * stop before a trailing short entry rather than cutting it into a marker, and fit oversized ones. */
function fitContainerEntry(
  element: unknown,
  available: number,
  depth: number,
  hasKeptEntries: boolean,
): { value: unknown; size: number } | null {
  const size = measureJsonBytesUpTo(element, available, depth + 1);
  if (size <= available) return { value: element, size };
  if (
    hasKeptEntries &&
    (available < SHORT_STRING ||
      measureJsonBytesUpTo(element, SHORT_STRING, depth + 1) <= SHORT_STRING)
  ) {
    return null;
  }
  const next = fitValue(element, available, depth + 1);
  const nextSize = measureJsonBytesUpTo(next, available, depth + 1);
  return nextSize <= available ? { value: next, size: nextSize } : null;
}

function fitArray(value: readonly unknown[], budget: number, depth: number): unknown[] {
  const inner = Math.max(0, budget - 2);
  let used = 0;
  let changed = false;
  const output: unknown[] = [];
  for (const element of value) {
    const comma = output.length > 0 ? 1 : 0;
    const available = inner - used - comma;
    if (available <= 0) {
      changed = true;
      break;
    }
    const fitted = fitContainerEntry(element, available, depth, output.length > 0);
    if (!fitted) {
      changed = true;
      break;
    }
    changed ||= fitted.value !== element;
    output.push(fitted.value);
    used += comma + fitted.size;
  }
  return changed ? output : [...value];
}

function fitObjectDroppingKeys(
  value: Record<string, unknown>,
  inner: number,
  depth: number,
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  let used = 0;
  let count = 0;
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    const child = value[key];
    if (isOmittedObjectValue(child)) continue;
    const keyOverhead = 3 + jsonStringContentBytesUpTo(key, inner);
    // Skip a single key that cannot fit by itself so smaller sibling keys can still be kept.
    if (keyOverhead + 1 > inner) continue;
    const comma = count > 0 ? 1 : 0;
    const available = inner - used - comma - keyOverhead;
    if (available < 1) break;
    const fitted = fitContainerEntry(child, available, depth, count > 0);
    if (!fitted) break;
    output[key] = fitted.value;
    used += comma + keyOverhead + fitted.size;
    count += 1;
  }
  return output;
}

function fitObject(
  value: Record<string, unknown>,
  budget: number,
  depth: number,
): Record<string, unknown> {
  const inner = Math.max(0, budget - 2);
  const entries: Array<{ key: string; value: unknown; keyOverhead: number }> = [];
  let minTotal = 0;
  let overheadTotal = 0;
  let dropMode = false;
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    const child = value[key];
    if (isOmittedObjectValue(child)) continue;
    const comma = entries.length > 0 ? 1 : 0;
    const keyOverhead = 3 + jsonStringContentBytesUpTo(key, inner);
    if (keyOverhead > inner || minTotal + comma + keyOverhead > inner) {
      dropMode = true;
      break;
    }
    const cappedSize = measureJsonBytesUpTo(child, SHORT_STRING, depth + 1);
    minTotal += comma + keyOverhead + cappedSize;
    if (minTotal > inner) {
      dropMode = true;
      break;
    }
    overheadTotal += comma + keyOverhead;
    entries.push({ key, value: child, keyOverhead });
  }
  if (dropMode) {
    return fitObjectDroppingKeys(value, inner, depth);
  }
  const available = inner - overheadTotal;
  const childSizes = entries.map((entry) => measureJsonBytesUpTo(entry.value, inner, depth + 1));
  const cap = findBudgetCap(childSizes, available);
  let changed = false;
  const output: Record<string, unknown> = {};
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const entryBudget = Math.min(childSizes[i], cap);
    const next =
      childSizes[i] <= entryBudget ? entry.value : fitValue(entry.value, entryBudget, depth + 1);
    changed ||= next !== entry.value;
    output[entry.key] = next;
  }
  return changed ? output : value;
}

function fitValue(value: unknown, budget: number, depth: number): unknown {
  if (depth > MAX_DEPTH) return DEPTH_TRUNCATED_MARKER;
  if (typeof value === "string") return cutStringToBytes(value, budget);
  if (Array.isArray(value)) return fitArray(value, budget, depth);
  if (typeof value === "object" && value !== null) {
    return fitObject(value as Record<string, unknown>, budget, depth);
  }
  return value;
}

/** Returns the item itself when it fits its serialized JSON UTF-8 byte budget; otherwise a copy
 * bounded strictly within that budget. */
export function limitAgentTimelineItemContent(item: AgentTimelineItem): AgentTimelineItem {
  const budget = item.type === "tool_call" ? TOOL_CALL_BUDGET : ITEM_BUDGET;
  if (measureJsonBytesUpTo(item, budget, 0) <= budget) return item;
  return fitValue(item, budget, 0) as AgentTimelineItem;
}

/** Bounds standalone timeline text (such as `providerPromptText`) to the non-tool item byte budget. */
export function limitAgentTimelineText(text: string): string {
  return cutStringToBytes(text, ITEM_BUDGET);
}

/** Maximum JSON string content bytes (excluding quotes) allowed for a streamed text item's `text`. */
export function streamedTextContentBudget(
  item: Extract<AgentTimelineItem, { type: "assistant_message" | "reasoning" }>,
): number {
  const envelopeBytes = measureJsonBytesUpTo({ ...item, text: "" }, ITEM_BUDGET, 0);
  return Math.max(0, ITEM_BUDGET - envelopeBytes);
}

export const STREAMED_TEXT_TRUNCATED = -1;

/** Returns a streamed text item's text, or empty string for non-text items. */
export function extractStreamedText(item: AgentTimelineItem): string {
  return item.type === "assistant_message" || item.type === "reasoning" ? item.text : "";
}

/** Advances a streamed text row's retained byte state for one incoming chunk. */
export function appendStreamedTextState(input: {
  item: Extract<AgentTimelineItem, { type: "assistant_message" | "reasoning" }>;
  chunk: string;
  previousBytes: number;
}): { text: string; marker: string; truncated: boolean; nextBytes: number } {
  if (input.previousBytes === STREAMED_TEXT_TRUNCATED) {
    return { text: "", marker: "", truncated: true, nextBytes: STREAMED_TEXT_TRUNCATED };
  }
  const result = sliceStreamedTextChunk({
    chunk: input.chunk,
    usedContentBytes: input.previousBytes,
    budgetContentBytes: streamedTextContentBudget(input.item),
  });
  return {
    text: result.text,
    marker: result.marker,
    truncated: result.truncated,
    nextBytes: result.truncated
      ? STREAMED_TEXT_TRUNCATED
      : input.previousBytes + result.contentBytes,
  };
}

/** Fits an incoming streamed text chunk into the remaining JSON byte budget of a projected
 * `assistant_message` or `reasoning` row. Reserves space for the truncation marker so an overflow
 * on any chunk always emits a visible marker without rewriting earlier chunks. */
export function sliceStreamedTextChunk(input: {
  chunk: string;
  usedContentBytes: number;
  budgetContentBytes: number;
}): { text: string; truncated: boolean; marker: string; contentBytes: number } {
  const chunkBytes = jsonStringContentBytes(input.chunk);
  const limitWithoutMarker = Math.max(
    0,
    input.budgetContentBytes - STREAMED_TEXT_MARKER_CONTENT_BYTES,
  );
  if (input.usedContentBytes + chunkBytes <= limitWithoutMarker) {
    return { text: input.chunk, truncated: false, marker: "", contentBytes: chunkBytes };
  }
  const remaining = Math.max(0, limitWithoutMarker - input.usedContentBytes);
  const prefix =
    remaining > 0 ? retainTextPrefixByJsonBytes(input.chunk, remaining) : { text: "", bytes: 0 };
  return {
    text: prefix.text,
    truncated: true,
    marker: STREAMED_TEXT_TRUNCATED_MARKER,
    contentBytes: prefix.bytes,
  };
}

/** Characters each output field keeps when a timeline page sends a tool call as a preview. */
export const TOOL_CALL_PREVIEW_CHARS = 1_000;
// An `unknown` output (MCP results) keeps this much JSON, cut by the same rules as an item.
const TOOL_CALL_PREVIEW_VALUE_BUDGET = 2 * 1024;
// Preview cuts still use the fork character-budget helpers; item limits above stay on UTF-8 bytes.
const NODE_COST = 8;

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
  if (depth > MAX_DEPTH) return DEPTH_TRUNCATED_MARKER;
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
