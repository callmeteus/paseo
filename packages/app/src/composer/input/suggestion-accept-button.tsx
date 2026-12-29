import type { Ref } from "react";
import { View } from "react-native";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { iconSizeFor } from "@/components/ui/control-geometry";
import { controlSizingForLayout } from "@/components/ui/control-sizing";
import {
  mutedIconColorMapping,
  smallIconButtonChromeFrameSize,
} from "@/components/ui/icon-button-chrome";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { ICON_STROKE_WIDTH } from "@/styles/theme";
import type { EditingTextInputHandle, EditingTextInputProps } from "@/components/ui/text-input";

/** Where the suggestion's last line ends, in the text surface's coordinates. */
export interface SuggestionEnd {
  x: number;
  centerY: number;
}

export interface SuggestionAcceptProps {
  suggestion: string;
  /** The input's own style, so the measured copy wraps where the placeholder does. */
  textInputStyle: EditingTextInputProps["style"];
  inputRef: { readonly current: EditingTextInputHandle | null };
  compact: boolean;
  onAccept: () => void;
}

/** Touch has no Tab key, so touch-sized composers get a button to accept the suggestion. */
export function offersSuggestionAcceptButton(compact: boolean): boolean {
  return controlSizingForLayout(compact) === "touch";
}

const ThemedChevronRight = withUnistyles(ChevronRight, mutedIconColorMapping);

/** Space between the last word and the chevron's ink. */
const GLYPH_GAP = 4;

export function SuggestionAcceptButton(props: {
  end: SuggestionEnd;
  compact: boolean;
  onAccept: () => void;
  slotRef?: Ref<View>;
}) {
  const { t } = useTranslation();
  const frame = smallIconButtonChromeFrameSize(props.compact);
  const glyph = iconSizeFor("sm")[controlSizingForLayout(props.compact)];
  // The hitbox is larger than the glyph, so it hangs off the glyph on every side and the ink
  // starts right after the last word.
  const hang = (frame - glyph) / 2;
  return (
    <View
      ref={props.slotRef}
      pointerEvents="box-none"
      style={[
        styles.slot,
        { left: props.end.x + GLYPH_GAP - hang, top: props.end.centerY - frame / 2 },
      ]}
    >
      <ToolbarButton
        round
        compact={props.compact}
        label={t("composer.input.acceptSuggestion")}
        onPress={props.onAccept}
        testID="composer-accept-suggestion"
      >
        <ThemedChevronRight size={glyph} strokeWidth={ICON_STROKE_WIDTH} />
      </ToolbarButton>
    </View>
  );
}

const styles = StyleSheet.create({
  slot: {
    position: "absolute",
  },
});
