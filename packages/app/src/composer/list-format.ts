export interface ComposerListMarker {
  start: number;
  end: number;
  kind: "bullet" | "ordered";
}

export interface ComposerMirrorPiece {
  start: number;
  text: string;
  kind: "plain" | "skill" | "bullet" | "ordered" | "code";
}

export interface ComposerInlineCodeSpan {
  start: number;
  end: number;
}

// A single lowercase letter is a nested ordered marker (a., b.). Two letters would read "ok. "
// at the start of a line as a list.
const LIST_MARKER = /^( *)([-*+]|\d{1,9}\.|[a-z]\.) /;

/**
 * List markers the composer draws in place of the source glyph.
 * The range is only the marker token, so the following space stays a space and
 * the line keeps the same width as the textarea under it.
 */
export function findComposerListMarkers(text: string): ComposerListMarker[] {
  const markers: ComposerListMarker[] = [];
  const lines = text.split("\n");
  let offset = 0;
  for (const line of lines) {
    const match = LIST_MARKER.exec(line);
    if (match?.[2]) {
      const indent = match[1] ?? "";
      const token = match[2];
      const start = offset + indent.length;
      markers.push({
        start,
        end: start + token.length,
        kind: token === "-" || token === "*" || token === "+" ? "bullet" : "ordered",
      });
    }
    offset += line.length + 1;
  }
  return markers;
}

export function hasComposerListMarker(text: string): boolean {
  const lines = text.split("\n");
  for (const line of lines) {
    if (LIST_MARKER.test(line)) return true;
  }
  return false;
}

/**
 * Closed inline code on a single line. An unclosed backtick stays plain text,
 * and a fence line is not inline code.
 */
export function findComposerInlineCode(text: string): ComposerInlineCodeSpan[] {
  const spans: ComposerInlineCodeSpan[] = [];
  let open: OpenFence | null = null;
  let offset = 0;
  for (const line of text.split("\n")) {
    const marker = fenceToken(line);
    if (marker) {
      open = nextFence(open, line);
    } else if (!open) {
      collectInlineCode(line, offset, spans);
    }
    offset += line.length + 1;
  }
  return spans;
}

export function hasComposerInlineCode(text: string): boolean {
  return findComposerInlineCode(text).length > 0;
}

interface ComposerCaret {
  start: number;
  end: number;
}

export interface ComposerListContinuation {
  text: string;
  selection: ComposerCaret;
}

/**
 * Enter submits only where the composer offers Enter-to-send (desktop web).
 * Everywhere else it breaks the line, and a break inside a list opens the next
 * item, so compact web must not be treated as a submit.
 */
export function breaksComposerLineOnEnter(input: {
  shiftKey: boolean;
  submitOnEnter: boolean;
}): boolean {
  return input.shiftKey || !input.submitOnEnter;
}

/**
 * Opens the next item of the list the caret is in.
 * An empty item is removed and the line stays blank, so pressing the break
 * again ends the list. Returns null when this break should be a plain newline.
 */
export function continueComposerList(
  text: string,
  selection: ComposerCaret,
): ComposerListContinuation | null {
  if (selection.start !== selection.end) return null;
  const caret = clamp(selection.start, 0, text.length);
  const line = lineAt(text, caret);
  const marker = matchListMarker(line.text);
  if (!marker || isInsideFence(text, line.start)) return null;
  if (marker.content.trim().length === 0) {
    const next = text.slice(0, line.start) + text.slice(line.end);
    return { text: next, selection: { start: line.start, end: line.start } };
  }

  const split = Math.max(caret, line.start + marker.prefixLength);
  const token =
    marker.kind === "ordered" ? formatOrderedToken(marker.style, marker.number + 1) : marker.token;
  const insertion = `\n${marker.indent}${token} `;
  const nextCaret = split + insertion.length;
  let next = text.slice(0, split) + insertion + text.slice(split);
  if (marker.kind === "ordered") {
    next = renumberOrderedTail(next, nextCaret, marker.indent, marker.number + 2, marker.style);
  }
  return { text: next, selection: { start: nextCaret, end: nextCaret } };
}

/**
 * Indents or outdents the list lines the caret is on.
 * Returns null when any touched line is not a list item, so Tab keeps its
 * other job. Outdenting an item already at the margin removes its marker, which
 * takes the item out of the list. A moved ordered item takes the numbering of
 * the level it lands on, and the level it left closes the gap.
 */
export function indentComposerList(
  text: string,
  selection: ComposerCaret,
  direction: "in" | "out",
): ComposerListContinuation | null {
  const lines = textLines(text);
  const touched = touchedLineIndexes(lines, text.length, selection);
  const edits: ListIndentEdit[] = [];
  for (let index = touched.first; index <= touched.last; index += 1) {
    const line = lines[index];
    if (!line || isInsideFence(text, line.start)) return null;
    const edit = listIndentEdit(line, direction);
    if (!edit) return null;
    edits.push(edit);
  }
  const result = applyListIndent(text, selection, edits);
  const removal = edits.length === 1 ? edits[0] : undefined;
  if (!removal?.removed || removal.removedNumber === undefined) {
    const moved: number[] = [];
    for (let index = touched.first; index <= touched.last; index += 1) moved.push(index);
    return renumberMovedItems(result, moved);
  }
  // The item left the list, so its ordered siblings keep counting from where it
  // stopped instead of restarting at the removed number.
  return {
    text: renumberOrderedTail(
      result.text,
      removal.start,
      "",
      removal.removedNumber,
      removal.removedStyle ?? "decimal",
    ),
    selection: result.selection,
  };
}

interface LineEdit {
  start: number;
  oldLength: number;
  newLength: number;
}

/**
 * Renumbers an ordered run after a whole item line was deleted, keeping the
 * number of the run's first item. A list that starts at 3 keeps counting
 * 3, 4, 5, and a sparse list survives every edit that does not remove an item.
 * Returns null when the change removed no complete list line.
 */
export function renumberComposerListAfterDeletion(
  previous: string,
  next: string,
  selection: ComposerCaret,
): ComposerListContinuation | null {
  const removed = removedRange(previous, next);
  if (!removed) return null;
  const previousLines = textLines(previous);
  const deletedIndex = fullyRemovedOrderedLine(previousLines, removed.start, removed.end);
  if (deletedIndex === null) return null;
  const deleted = matchListMarker(previousLines[deletedIndex]?.text ?? "");
  if (deleted?.kind !== "ordered") return null;

  let first = deletedIndex;
  while (first > 0) {
    const above = matchListMarker(previousLines[first - 1]?.text ?? "");
    if (above?.kind !== "ordered" || above.indent !== deleted.indent) break;
    first -= 1;
  }
  const firstMarker = matchListMarker(previousLines[first]?.text ?? "");
  if (firstMarker?.kind !== "ordered") return null;

  const nextLines = textLines(next);
  const anchor = lineIndexAt(
    nextLines.map((line) => line.text),
    clamp(removed.start, 0, next.length),
  );
  const run = orderedRunAround(nextLines, anchor, deleted.indent);
  if (!run) return null;

  const edits: LineEdit[] = [];
  const rebuilt = nextLines.map((line, index) => {
    if (index < run.first || index > run.last) return line.text;
    const marker = matchListMarker(line.text);
    if (marker?.kind !== "ordered") return line.text;
    const token = formatOrderedToken(firstMarker.style, firstMarker.number + (index - run.first));
    if (token === marker.token) return line.text;
    edits.push({
      start: line.start + marker.indent.length,
      oldLength: marker.token.length,
      newLength: token.length,
    });
    return `${marker.indent}${token}${line.text.slice(marker.indent.length + marker.token.length)}`;
  });
  if (edits.length === 0) return null;

  const text = rebuilt.join("\n");
  return {
    text,
    selection: {
      start: clamp(mapCaretThroughEdits(selection.start, edits), 0, text.length),
      end: clamp(mapCaretThroughEdits(selection.end, edits), 0, text.length),
    },
  };
}

/** The span a single replacement removed from the previous text, or null for anything else. */
function removedRange(previous: string, next: string): { start: number; end: number } | null {
  const shared = Math.min(previous.length, next.length);
  let start = 0;
  while (start < shared && previous[start] === next[start]) start += 1;
  let previousEnd = previous.length;
  let nextEnd = next.length;
  while (
    previousEnd > start &&
    nextEnd > start &&
    previous[previousEnd - 1] === next[nextEnd - 1]
  ) {
    previousEnd -= 1;
    nextEnd -= 1;
  }
  // Insertions and replacements are not deletions.
  if (previousEnd <= start || nextEnd !== start) return null;
  return { start, end: previousEnd };
}

/** Index of an ordered item whose whole line, newline included, sits inside the removal. */
function fullyRemovedOrderedLine(
  lines: readonly TextLine[],
  start: number,
  end: number,
): number | null {
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const lineEnd = line.start + line.text.length;
    const withBreak = index < lines.length - 1 ? lineEnd + 1 : lineEnd;
    if (line.start < start || withBreak > end) continue;
    if (matchListMarker(line.text)?.kind === "ordered") return index;
  }
  return null;
}

/** The contiguous ordered items at one indent that now surround a position. */
function orderedRunAround(
  lines: readonly TextLine[],
  index: number,
  indent: string,
): { first: number; last: number } | null {
  const matches = (candidate: number) => {
    const marker = matchListMarker(lines[candidate]?.text ?? "");
    return marker?.kind === "ordered" && marker.indent === indent;
  };
  let seed = -1;
  if (matches(index)) seed = index;
  else if (index > 0 && matches(index - 1)) seed = index - 1;
  else if (matches(index + 1)) seed = index + 1;
  if (seed < 0) return null;
  let first = seed;
  while (first > 0 && matches(first - 1)) first -= 1;
  let last = seed;
  while (last + 1 < lines.length && matches(last + 1)) last += 1;
  return { first, last };
}

function mapCaretThroughEdits(caret: number, edits: readonly LineEdit[]): number {
  let mapped = caret;
  for (const edit of edits) {
    if (caret <= edit.start) continue;
    if (caret >= edit.start + edit.oldLength) {
      mapped += edit.newLength - edit.oldLength;
      continue;
    }
    return edit.start + edit.newLength;
  }
  return mapped;
}

/**
 * Splits composer text into the pieces the mirror paints.
 * A list marker wins over a skill token that starts in the same place, so the
 * marker width stays equal to the characters in the textarea.
 */
export function composeComposerMirrorPieces(
  text: string,
  skillRanges: readonly { start: number; end: number }[],
): ComposerMirrorPiece[] {
  const spans: ComposerMirrorPiece[] = [
    ...findComposerListMarkers(text).map((marker) => ({
      start: marker.start,
      text: text.slice(marker.start, marker.end),
      kind: marker.kind,
    })),
    ...findComposerInlineCode(text).map((span) => ({
      start: span.start,
      text: text.slice(span.start, span.end),
      kind: "code" as const,
    })),
    ...skillRanges.map((range) => ({
      start: range.start,
      text: text.slice(range.start, range.end),
      kind: "skill" as const,
    })),
  ].sort((left, right) => left.start - right.start);

  const pieces: ComposerMirrorPiece[] = [];
  let cursor = 0;
  for (const span of spans) {
    const end = span.start + span.text.length;
    const start = Math.max(span.start, cursor);
    if (span.text.length === 0 || end <= cursor) continue;
    if (start > cursor) {
      pieces.push({ start: cursor, text: text.slice(cursor, start), kind: "plain" });
    }
    pieces.push(
      start === span.start ? span : { start, text: text.slice(start, end), kind: span.kind },
    );
    cursor = end;
  }
  if (cursor < text.length) {
    pieces.push({ start: cursor, text: text.slice(cursor), kind: "plain" });
  }
  return pieces;
}

interface BulletMarkerMatch {
  indent: string;
  token: string;
  prefixLength: number;
  content: string;
  kind: "bullet";
}

/** Ordered levels alternate between these, so a nested list reads apart from its parent. */
type OrderedStyle = "decimal" | "alpha";

interface OrderedMarkerMatch {
  indent: string;
  token: string;
  prefixLength: number;
  content: string;
  kind: "ordered";
  style: OrderedStyle;
  /** Position in the list, counted from 1 in either style (a. is 1). */
  number: number;
}

type ListMarkerMatch = BulletMarkerMatch | OrderedMarkerMatch;

function matchListMarker(line: string): ListMarkerMatch | null {
  const match = LIST_MARKER.exec(line);
  if (!match) return null;
  const token = match[2];
  if (!token) return null;
  const indent = match[1] ?? "";
  const prefixLength = indent.length + token.length + 1;
  const content = line.slice(prefixLength);
  if (!token.endsWith(".")) {
    return { indent, token, prefixLength, content, kind: "bullet" };
  }
  const label = token.slice(0, -1);
  const decimal = /^\d/.test(label);
  return {
    indent,
    token,
    prefixLength,
    content,
    kind: "ordered",
    style: decimal ? "decimal" : "alpha",
    number: decimal ? Number(label) : label.charCodeAt(0) - 96,
  };
}

/** Letters stop at z; a longer lettered list keeps counting in numbers. */
function formatOrderedToken(style: OrderedStyle, number: number): string {
  if (style === "alpha" && number >= 1 && number <= 26) {
    return `${String.fromCharCode(96 + number)}.`;
  }
  return `${number}.`;
}

interface TextLine {
  start: number;
  end: number;
  text: string;
}

function lineAt(text: string, caret: number): TextLine {
  const start = caret === 0 ? 0 : text.lastIndexOf("\n", caret - 1) + 1;
  const breakAt = text.indexOf("\n", start);
  const end = breakAt === -1 ? text.length : breakAt;
  return { start, end, text: text.slice(start, end) };
}

function renumberOrderedTail(
  text: string,
  caret: number,
  indent: string,
  nextNumber: number,
  style: OrderedStyle,
): string {
  const lines = text.split("\n");
  const caretLine = lineIndexAt(lines, caret);
  let number = nextNumber;
  for (let index = caretLine + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.trim().length === 0) break;
    const marker = matchListMarker(line);
    if (!marker) break;
    const nested = marker.indent.length > indent.length && marker.indent.startsWith(indent);
    if (nested) continue;
    if (marker.indent !== indent || marker.kind !== "ordered") break;
    lines[index] = `${marker.indent}${formatOrderedToken(style, number)} ${marker.content}`;
    number += 1;
  }
  return lines.join("\n");
}

function lineIndexAt(lines: readonly string[], caret: number): number {
  let offset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const lineEnd = offset + line.length;
    if (caret <= lineEnd) return index;
    offset = lineEnd + 1;
  }
  return Math.max(0, lines.length - 1);
}

interface OpenFence {
  char: "`" | "~";
  length: number;
}

function isInsideFence(text: string, lineStart: number): boolean {
  let open: OpenFence | null = null;
  let offset = 0;
  for (const line of text.split("\n")) {
    if (offset >= lineStart) return open !== null;
    open = nextFence(open, line);
    offset += line.length + 1;
  }
  return false;
}

function nextFence(open: OpenFence | null, line: string): OpenFence | null {
  const marker = fenceToken(line);
  if (!marker) return open;
  const closes =
    open !== null && marker.char === open.char && marker.length >= open.length && marker.closes;
  if (closes) return null;
  if (open === null) return { char: marker.char, length: marker.length };
  return open;
}

function fenceToken(line: string): { char: "`" | "~"; length: number; closes: boolean } | null {
  const match = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  const token = match[2];
  if (!token) return null;
  const char = token.startsWith("`") ? "`" : "~";
  const rest = match[3] ?? "";
  return { char, length: token.length, closes: rest.trim().length === 0 };
}

const INLINE_CODE = /(`+)([^\n]*?)\1/g;

function collectInlineCode(line: string, offset: number, spans: ComposerInlineCodeSpan[]): void {
  INLINE_CODE.lastIndex = 0;
  let match = INLINE_CODE.exec(line);
  while (match) {
    const body = match[2] ?? "";
    if (body.length > 0) {
      spans.push({ start: offset + match.index, end: offset + match.index + match[0].length });
    }
    match = INLINE_CODE.exec(line);
  }
}

interface ListIndentEdit {
  start: number;
  added: number;
  removed: number;
  text: string;
  /** Number of an ordered item that left the list, so its siblings continue from it. */
  removedNumber?: number;
  removedStyle?: OrderedStyle;
}

function textLines(text: string): TextLine[] {
  const lines: TextLine[] = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    lines.push({ start: offset, end: offset + line.length, text: line });
    offset += line.length + 1;
  }
  return lines;
}

function touchedLineIndexes(
  lines: readonly TextLine[],
  textLength: number,
  selection: ComposerCaret,
): { first: number; last: number } {
  const from = clamp(Math.min(selection.start, selection.end), 0, textLength);
  const to = clamp(Math.max(selection.start, selection.end), 0, textLength);
  const anchor = to > from ? to - 1 : to;
  const raw = lines.map((line) => line.text);
  return { first: lineIndexAt(raw, from), last: lineIndexAt(raw, anchor) };
}

function listIndentEdit(line: TextLine, direction: "in" | "out"): ListIndentEdit | null {
  const marker = matchListMarker(line.text);
  if (!marker) return null;
  if (direction === "out" && marker.indent.length === 0) {
    // Already at the margin: the marker is what leaves, and the text stays prose.
    return {
      start: line.start,
      added: 0,
      removed: marker.prefixLength,
      text: marker.content,
      ...(marker.kind === "ordered"
        ? { removedNumber: marker.number, removedStyle: marker.style }
        : {}),
    };
  }
  const step = marker.prefixLength - marker.indent.length;
  const removed = direction === "out" ? Math.min(marker.indent.length, step) : 0;
  const added = direction === "in" ? step : 0;
  return {
    start: line.start,
    added,
    removed,
    text: `${" ".repeat(added)}${line.text.slice(removed)}`,
  };
}

function applyListIndent(
  text: string,
  selection: ComposerCaret,
  edits: readonly ListIndentEdit[],
): ComposerListContinuation {
  let next = "";
  let cursor = 0;
  for (const edit of edits) {
    next += text.slice(cursor, edit.start);
    next += edit.text;
    cursor = edit.start + edit.removed + (edit.text.length - edit.added);
  }
  next += text.slice(cursor);
  return {
    text: next,
    selection: {
      start: mapIndentIndex(selection.start, edits),
      end: mapIndentIndex(selection.end, edits),
    },
  };
}

function mapIndentIndex(index: number, edits: readonly ListIndentEdit[]): number {
  let shift = 0;
  for (const edit of edits) {
    if (index < edit.start) break;
    if (index < edit.start + edit.removed) return edit.start + shift;
    shift += edit.added - edit.removed;
  }
  return index + shift;
}

interface ListRun {
  lines: number[];
  /** The item line this run is nested under, or null at the top of the block. */
  parent: number | null;
}

/** Items at one indent under one parent, in document order, for the list lines first..last. */
function listRuns(lines: readonly TextLine[], first: number, last: number): ListRun[] {
  const runs: ListRun[] = [];
  const levels: { indent: number; run: ListRun; item: number }[] = [];
  for (let index = first; index <= last; index += 1) {
    const indent = matchListMarker(lines[index]?.text ?? "")?.indent.length ?? 0;
    while ((levels.at(-1)?.indent ?? -1) > indent) levels.pop();
    const top = levels.at(-1);
    if (top && top.indent === indent) {
      top.run.lines.push(index);
      top.item = index;
      continue;
    }
    const run: ListRun = { lines: [index], parent: top?.item ?? null };
    runs.push(run);
    levels.push({ indent, run, item: index });
  }
  return runs;
}

/**
 * Renumbers the runs a Tab or Shift+Tab changed: the run a moved item joined, the run it
 * left, and a run it now parents. A run the move created counts from 1 in the style that
 * alternates with its parent's (1. → a. → 1.); any other run keeps its first number and style.
 */
function renumberMovedItems(
  result: ComposerListContinuation,
  movedLines: readonly number[],
): ComposerListContinuation {
  const lines = textLines(result.text);
  const moved = new Set(movedLines.filter((index) => isListItemLine(lines, index)));
  if (moved.size === 0) return result;
  const tokens = planMovedRunTokens(lines, moved);
  return rewriteOrderedTokens(result, lines, tokens);
}

interface PlannedToken {
  token: string;
  style: OrderedStyle;
}

function isListItemLine(lines: readonly TextLine[], index: number): boolean {
  return matchListMarker(lines[index]?.text ?? "") !== null;
}

/** A nested ordered list counts in the other style from its parent: 1. → a. → 1. */
function nestedOrderedStyle(parent: OrderedStyle | null): OrderedStyle {
  return parent === "decimal" ? "alpha" : "decimal";
}

/** The contiguous list lines around the moved items. A blank or prose line ends the list. */
function listBlockAround(
  lines: readonly TextLine[],
  lowest: number,
  highest: number,
): { first: number; last: number } {
  let first = lowest;
  while (first > 0 && isListItemLine(lines, first - 1)) first -= 1;
  let last = highest;
  while (last + 1 < lines.length && isListItemLine(lines, last + 1)) last += 1;
  return { first, last };
}

/**
 * How a move touched a run. `created`: the move started it, as the moved item's new level or
 * the items a moved item now parents. `joined`: a moved item is in it, or it closed around one.
 */
function runMoveRole(
  run: ListRun,
  moved: ReadonlySet<number>,
  span: { lowest: number; highest: number },
): "created" | "joined" | null {
  const head = run.lines[0];
  if (head === undefined) return null;
  if (moved.has(head) || (run.parent !== null && moved.has(run.parent))) return "created";
  if (run.lines.some((index) => moved.has(index))) return "joined";
  const tail = run.lines.at(-1) ?? head;
  return head < span.lowest && tail > span.highest ? "joined" : null;
}

function planMovedRunTokens(
  lines: readonly TextLine[],
  moved: ReadonlySet<number>,
): Map<number, PlannedToken> {
  const span = { lowest: Math.min(...moved), highest: Math.max(...moved) };
  const block = listBlockAround(lines, span.lowest, span.highest);
  const tokens = new Map<number, PlannedToken>();
  const styleOf = (index: number): OrderedStyle | null => {
    const assigned = tokens.get(index);
    if (assigned) return assigned.style;
    const marker = matchListMarker(lines[index]?.text ?? "");
    return marker?.kind === "ordered" ? marker.style : null;
  };
  // Runs come in document order, so a parent's new style is planned before its children read it.
  for (const run of listRuns(lines, block.first, block.last)) {
    const role = runMoveRole(run, moved, span);
    if (!role) continue;
    const ordered = run.lines.filter(
      (index) => matchListMarker(lines[index]?.text ?? "")?.kind === "ordered",
    );
    const firstOrdered = matchListMarker(lines[ordered[0] ?? -1]?.text ?? "");
    if (firstOrdered?.kind !== "ordered") continue;
    const created = role === "created";
    const style = created
      ? nestedOrderedStyle(run.parent === null ? null : styleOf(run.parent))
      : firstOrdered.style;
    let number = created ? 1 : firstOrdered.number;
    for (const index of ordered) {
      tokens.set(index, { token: formatOrderedToken(style, number), style });
      number += 1;
    }
  }
  return tokens;
}

function rewriteOrderedTokens(
  result: ComposerListContinuation,
  lines: readonly TextLine[],
  tokens: ReadonlyMap<number, PlannedToken>,
): ComposerListContinuation {
  const edits: LineEdit[] = [];
  const rebuilt = lines.map((line, index) => {
    const marker = matchListMarker(line.text);
    const token = tokens.get(index)?.token;
    if (!marker || !token || token === marker.token) return line.text;
    edits.push({
      start: line.start + marker.indent.length,
      oldLength: marker.token.length,
      newLength: token.length,
    });
    return `${marker.indent}${token}${line.text.slice(marker.indent.length + marker.token.length)}`;
  });
  if (edits.length === 0) return result;
  const text = rebuilt.join("\n");
  return {
    text,
    selection: {
      start: clamp(mapCaretThroughEdits(result.selection.start, edits), 0, text.length),
      end: clamp(mapCaretThroughEdits(result.selection.end, edits), 0, text.length),
    },
  };
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
