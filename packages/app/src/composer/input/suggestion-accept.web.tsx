import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { Text, type View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { getTextInputNativeElement, INPUT_MIRROR_COMPUTED_STYLES } from "./input-mirror";
import {
  SuggestionAcceptButton,
  type SuggestionAcceptProps,
  type SuggestionEnd,
} from "./suggestion-accept-button";

/**
 * The suggestion is the textarea's placeholder, which has no box to measure. A hidden mirror that
 * copies the textarea's computed styles wraps the same way, and a marker after its last character
 * sits where the placeholder ends.
 */
export function SuggestionAccept(props: SuggestionAcceptProps) {
  const { inputRef, suggestion } = props;
  const mirrorRef = useRef<ComponentRef<typeof Text> | null>(null);
  const markerRef = useRef<ComponentRef<typeof Text> | null>(null);
  const slotRef = useRef<View | null>(null);
  const [end, setEnd] = useState<SuggestionEnd | null>(null);

  useLayoutEffect(() => {
    const input = getTextInputNativeElement(inputRef.current);
    const mirror = mirrorRef.current as unknown as HTMLElement | null;
    const marker = markerRef.current as unknown as HTMLElement | null;
    if (!input || !mirror || !marker) return;
    const measure = () => {
      const computed = window.getComputedStyle(input) as unknown as Record<string, string>;
      const mirrorStyle = mirror.style as unknown as Record<string, string>;
      for (const property of INPUT_MIRROR_COMPUTED_STYLES) {
        mirrorStyle[property] = computed[property] ?? "";
      }
      mirrorStyle.width = `${input.clientWidth}px`;
      mirrorStyle.boxSizing = "border-box";
      setEnd({
        x: marker.offsetLeft,
        centerY: marker.offsetTop + marker.offsetHeight / 2,
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(input);
    return () => observer.disconnect();
  }, [inputRef, suggestion]);

  // Tab leaves the caret in the field. A tap on the button would move focus to it and close the
  // on-screen keyboard, so the press keeps focus where it was.
  useEffect(() => {
    const slot = slotRef.current as unknown as HTMLElement | null;
    if (!slot) return;
    const keepFocus = (event: MouseEvent) => event.preventDefault();
    slot.addEventListener("mousedown", keepFocus);
    return () => slot.removeEventListener("mousedown", keepFocus);
  }, [end]);

  return (
    <>
      <Text
        ref={mirrorRef}
        aria-hidden
        accessible={false}
        pointerEvents="none"
        style={styles.mirror}
      >
        {suggestion}
        <Text ref={markerRef}>{"​"}</Text>
      </Text>
      {end ? (
        <SuggestionAcceptButton
          end={end}
          compact={props.compact}
          onAccept={props.onAccept}
          slotRef={slotRef}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  mirror: {
    position: "absolute",
    top: 0,
    left: 0,
    opacity: 0,
  },
});
