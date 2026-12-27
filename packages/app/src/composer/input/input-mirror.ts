import type { EditingTextInputHandle } from "@/components/ui/text-input";

/**
 * The textarea's computed properties a mirror copies so its text wraps where the textarea's does.
 * Responsive padding, line height and box sizing differ per surface, so a mirror that reads them
 * from style props wraps a character late and lands on the wrong line.
 */
export const INPUT_MIRROR_COMPUTED_STYLES = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariant",
  "lineHeight",
  "letterSpacing",
  "wordSpacing",
  "textTransform",
  "textIndent",
  "whiteSpace",
  "wordWrap",
  "overflowWrap",
  "wordBreak",
  "tabSize",
  "textAlign",
  "direction",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
] as const;

/** The DOM element behind a composer input. Web only: native has no `HTMLElement`. */
export function getTextInputNativeElement(
  current: EditingTextInputHandle | null,
): HTMLElement | null {
  if (!current) return null;
  const native = typeof current.getNativeRef === "function" ? current.getNativeRef() : current;
  return native instanceof HTMLElement ? native : null;
}
