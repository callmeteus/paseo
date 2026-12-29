import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { StatusRing } from "@/components/status-ring";
import type { MenuAttentionSummary, MenuAttentionTone } from "@/utils/menu-attention-summary";

const COUNT_BADGE_SIZE = 16;

export function MenuAttentionBadge({ summary }: { summary: MenuAttentionSummary }) {
  if (summary.count === 0 && !summary.running) {
    return null;
  }

  return (
    <View pointerEvents="none" style={styles.overlay}>
      {summary.count > 0 && summary.tone ? (
        <View
          style={[styles.countBadge, countFillStyle(summary.tone)]}
          testID="menu-attention-count"
        >
          <Text style={styles.countText}>{summary.count}</Text>
        </View>
      ) : null}
      {summary.running ? (
        <View style={styles.runningSlot} testID="menu-attention-running">
          <StatusRing backdrop="surface0" />
        </View>
      ) : null}
    </View>
  );
}

function countFillStyle(tone: MenuAttentionTone) {
  switch (tone) {
    case "needs_input":
      return styles.countNeedsInput;
    case "failed":
      return styles.countFailed;
    case "attention":
      return styles.countAttention;
  }
}

const styles = StyleSheet.create((theme) => ({
  overlay: {
    ...StyleSheet.absoluteFillObject,
  },
  countBadge: {
    position: "absolute",
    top: -2,
    right: -4,
    minWidth: COUNT_BADGE_SIZE,
    height: COUNT_BADGE_SIZE,
    paddingHorizontal: 3,
    borderRadius: theme.borderRadius.full,
    borderWidth: 2,
    borderColor: theme.colors.surface0,
    alignItems: "center",
    justifyContent: "center",
  },
  countNeedsInput: {
    backgroundColor: theme.colors.statusDotWarning,
  },
  countFailed: {
    backgroundColor: theme.colors.statusDotDanger,
  },
  countAttention: {
    backgroundColor: theme.colors.statusDotSuccess,
  },
  countText: {
    fontSize: theme.fontSize["2xs"],
    lineHeight: 12,
    includeFontPadding: false,
    textAlign: "center",
    textAlignVertical: "center",
    fontWeight: theme.fontWeight.normal,
    color: theme.colors.surface0,
    fontVariant: ["tabular-nums"],
  },
  runningSlot: {
    position: "absolute",
    right: -3,
    bottom: -1,
  },
}));
