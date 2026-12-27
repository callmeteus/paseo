import { useCallback, useState } from "react";
import {
  StyleSheet as RNStyleSheet,
  Text,
  View,
  type TextLayoutEvent,
  type TextStyle,
} from "react-native";
import { StyleSheet } from "react-native-unistyles";
import {
  SuggestionAcceptButton,
  type SuggestionAcceptProps,
  type SuggestionEnd,
} from "./suggestion-accept-button";

function paddingOf(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

/**
 * The suggestion is the input's placeholder, which reports no layout. An invisible copy with the
 * input's typography, inside the input's padding box, wraps the same way, and its last line ends
 * where the placeholder does.
 */
export function SuggestionAccept(props: SuggestionAcceptProps) {
  const flat: TextStyle = RNStyleSheet.flatten(props.textInputStyle) ?? {};
  const inset = {
    top: paddingOf(flat.paddingTop ?? flat.paddingVertical ?? flat.padding),
    left: paddingOf(flat.paddingLeft ?? flat.paddingHorizontal ?? flat.padding),
    right: paddingOf(flat.paddingRight ?? flat.paddingHorizontal ?? flat.padding),
  };
  const [end, setEnd] = useState<SuggestionEnd | null>(null);
  const handleTextLayout = useCallback(
    (event: TextLayoutEvent) => {
      const last = event.nativeEvent.lines.at(-1);
      if (!last) return;
      setEnd({
        x: inset.left + last.x + last.width,
        centerY: inset.top + last.y + last.height / 2,
      });
    },
    [inset.left, inset.top],
  );
  return (
    <>
      <View
        pointerEvents="none"
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={[styles.measureBox, { top: inset.top, left: inset.left, right: inset.right }]}
      >
        <Text
          style={[
            {
              fontSize: flat.fontSize,
              fontWeight: flat.fontWeight,
              fontFamily: flat.fontFamily,
              lineHeight: flat.lineHeight,
              letterSpacing: flat.letterSpacing,
            },
            styles.invisible,
          ]}
          onTextLayout={handleTextLayout}
        >
          {props.suggestion}
        </Text>
      </View>
      {end ? (
        <SuggestionAcceptButton end={end} compact={props.compact} onAccept={props.onAccept} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  measureBox: {
    position: "absolute",
  },
  invisible: {
    opacity: 0,
  },
});
