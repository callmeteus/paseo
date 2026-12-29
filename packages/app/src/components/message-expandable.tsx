import { useDisclosureHold } from "@/agent-stream/disclosure";
import { LabelShimmer, useLabelMeasurements } from "@/components/label-shimmer";
import { useRetainedPanelActive } from "@/components/retained-panel";
import type { QualifierPaint, RenderQualifier } from "@/components/row-qualifier";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isNative, isWeb } from "@/constants/platform";
import { usePointerCapabilities } from "@/hooks/pointer-capabilities";
import { inlineUnistylesStyle } from "@/styles/unistyles-inline-style";
import { useToolCallExpanded } from "@/tool-calls/expansion-context";
import { useToolCallPresentation } from "@/tool-calls/use-tool-call-presentation";
import type { AgentMessage } from "@getpaseo/protocol/agent-message";
import type { McpToolIdentity, ToolCallDetail } from "@getpaseo/protocol/agent-types";
import MaskedView from "@react-native-masked-view/masked-view";
import type { ComponentType, ReactNode } from "react";
import * as React from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Square from "lucide-react-native/icons/square";
import {
  Pressable,
  StyleProp,
  Text,
  View,
  ViewStyle,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type TextStyle,
} from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, Rect, Stop, LinearGradient as SvgLinearGradient } from "react-native-svg";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { PlanCard } from "./plan-card";
import { ToolCallDetailsContent } from "./tool-call-details";
import { McpAppFrame } from "./mcp-app-frame";
import { ToolCallFullDetails } from "./tool-call-full-details";
import { useMcpAppHtml } from "./use-mcp-app-html";
import type { ToolCallFullDetailKey } from "@/tool-calls/use-tool-call-full-detail";
import {
  readMcpAppResult,
  readMcpToolName,
  readUnknownDetail,
  shouldRenderMcpApp,
} from "./mcp-app-detail";
import { useToolCallSheet } from "./tool-call-sheet";
import {
  ensureWebToolCallShimmerKeyframes,
  useDisableOuterSpacing,
  WEB_TOOLCALL_SHIMMER_ANIMATION_NAME,
  ThemedFileSymlinkIcon,
  ThemedTriangleAlertIcon,
  ThemedChevronRightIcon,
  ThemedChevronDownIcon,
  foregroundColorMapping,
  foregroundMutedColorMapping,
  mutedForegroundColorMapping,
  destructiveColorMapping,
  shouldStopDetailWheelPropagation,
} from "@/components/message-shared";
const ThemedSquareIcon = withUnistyles(Square);
const expandableBadgeStylesheet = StyleSheet.create((theme) => ({
  mcpAppFrame: {
    width: "100%",
    height: 280,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  container: {
    marginHorizontal: -13,
  },
  containerSpacing: {
    marginBottom: theme.spacing[1],
  },
  containerLastInSequence: {
    marginBottom: theme.spacing[4],
  },
  pressable: {
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: "transparent",
    overflow: "hidden",
  },
  pressablePressed: {
    opacity: 0.9,
  },
  disclosureButton: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    flexDirection: "row",
    alignItems: "center",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  labelRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    overflow: "hidden",
  },
  // The secondary label gives up its width first. The cap leaves it room beside a very long
  // qualifier.
  qualifier: {
    flexShrink: 0,
    maxWidth: "50%",
    paddingStart: theme.spacing[2],
  },
  iconBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    marginRight: theme.spacing[1],
    backgroundColor: "transparent",
  },
  label: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
    flexShrink: 0,
  },
  labelShrinkable: {
    flexShrink: 1,
    minWidth: 0,
  },
  labelActive: {
    color: theme.colors.foreground,
  },
  labelLoading: {
    color: theme.colors.foreground,
    opacity: 0.72,
  },
  // Shared by the secondary label and the qualifier.
  secondaryText: {
    flexShrink: 1,
    minWidth: 0,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
  },
  secondaryLabel: {
    marginLeft: theme.spacing[2],
  },
  secondaryTextActive: {
    color: theme.colors.foreground,
  },
  secondaryLabelActive: {
    color: theme.colors.foreground,
  },
  shimmerText: {
    color: "transparent",
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
  },
  spacer: {
    flex: 1,
  },
  chevron: {
    flexShrink: 0,
  },
  openFileButton: {
    marginRight: theme.spacing[2],
    marginLeft: theme.spacing[1],
    padding: theme.spacing[1],
    borderRadius: theme.borderRadius.md,
    flexShrink: 0,
  },
  openFileButtonPlaceholderIcon: {
    width: 14,
    height: 14,
  },
  detailWrapper: {
    borderBottomLeftRadius: theme.borderRadius.lg,
    borderBottomRightRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderTopWidth: 0,
    borderColor: theme.colors.border,
    padding: 0,
    gap: 0,
    flexShrink: 1,
    minWidth: 0,
    overflow: "hidden",
    ...(isWeb ? { cursor: "auto" as const, userSelect: "text" as const } : {}),
  },
  pressableExpanded: {
    backgroundColor: theme.colors.surfaceHover,
  },
  pressableExpandedAttached: {
    borderColor: theme.colors.border,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  // Details that do not sit in a card leave the header as a lone highlighted pill.
  pressableExpandedDetached: {
    borderRadius: theme.borderRadius.full,
  },
  detailWrapperBorderless: {
    borderWidth: 0,
  },
  // The sentence under "Pensei". Same reading text as a reply, lined up with the label,
  // without the tool-detail fill.
  thinkingBody: {
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.ui,
    fontSize: theme.fontSize.content,
    lineHeight: Math.round(theme.fontSize.content * 1.5),
    marginLeft: 22 + theme.spacing[1],
    paddingLeft: theme.spacing[2],
    paddingRight: theme.spacing[2],
    paddingBottom: theme.spacing[2],
    ...(isWeb ? { userSelect: "text" as const } : {}),
  },
  shimmerOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: "row",
    alignItems: "center",
    overflow: "hidden",
  },
  shimmerMaskRow: {
    flexDirection: "row",
    alignItems: "center",
    width: "100%",
    height: "100%",
  },
  nativeShimmerTrack: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    overflow: "hidden",
  },
  nativeShimmerPeak: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
  },
}));

interface NativeExpandableBadgeShimmerProps {
  label: string;
  secondaryLabel?: string;
  rowWidth: number;
  rowHeight: number;
  peakWidth: number;
  durationSeconds: number;
  gradientId: string;
  renderLabel?: (context: ExpandableBadgeLabelContext) => ReactNode;
}

const NativeExpandableBadgeShimmer = memo(function NativeExpandableBadgeShimmer({
  label,
  secondaryLabel,
  rowWidth,
  rowHeight,
  peakWidth,
  durationSeconds,
  gradientId,
  renderLabel,
}: NativeExpandableBadgeShimmerProps) {
  const isPanelActive = useRetainedPanelActive();
  const shimmerTranslateX = useSharedValue(0);

  useEffect(() => {
    if (!isPanelActive) {
      cancelAnimation(shimmerTranslateX);
      return;
    }
    const startPosition = -peakWidth;
    const endPosition = rowWidth + peakWidth;
    shimmerTranslateX.value = startPosition;
    shimmerTranslateX.value = withRepeat(
      withTiming(endPosition, {
        duration: durationSeconds * 1000,
        easing: Easing.linear,
      }),
      -1,
      false,
    );
    return () => {
      cancelAnimation(shimmerTranslateX);
    };
  }, [durationSeconds, isPanelActive, peakWidth, rowWidth, shimmerTranslateX]);

  const nativeShimmerPeakStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shimmerTranslateX.value }],
  }));

  const nativeShimmerTrackStyle = useMemo(
    () => [expandableBadgeStylesheet.nativeShimmerTrack, { width: rowWidth, height: rowHeight }],
    [rowHeight, rowWidth],
  );

  const nativeShimmerMaskStyle = useMemo(
    () => [expandableBadgeStylesheet.shimmerMaskRow, { width: rowWidth, height: rowHeight }],
    [rowHeight, rowWidth],
  );

  const nativeLabelMaskStyle = useMemo(
    () => [expandableBadgeStylesheet.label, { color: "#000000", opacity: 1 }],
    [],
  );

  const nativeSecondaryMaskStyle = useMemo(
    () => [expandableBadgeStylesheet.secondaryLabel, { color: "#000000", opacity: 1 }],
    [],
  );

  const nativeShimmerPeakCombinedStyle = useMemo(
    () => [
      expandableBadgeStylesheet.nativeShimmerPeak,
      nativeShimmerPeakStyle,
      { width: peakWidth, height: rowHeight },
    ],
    [nativeShimmerPeakStyle, peakWidth, rowHeight],
  );

  const maskElement = useMemo(
    () => (
      <View pointerEvents="none" style={nativeShimmerMaskStyle}>
        {renderLabel ? (
          renderLabel({ pass: "mask", textStyle: nativeLabelMaskStyle })
        ) : (
          <Text style={nativeLabelMaskStyle} numberOfLines={1}>
            {label}
          </Text>
        )}
        {secondaryLabel ? (
          <Text style={nativeSecondaryMaskStyle} numberOfLines={1}>
            {secondaryLabel}
          </Text>
        ) : (
          <View style={expandableBadgeStylesheet.spacer} />
        )}
      </View>
    ),
    [
      nativeShimmerMaskStyle,
      nativeLabelMaskStyle,
      nativeSecondaryMaskStyle,
      label,
      renderLabel,
      secondaryLabel,
    ],
  );

  return (
    <View style={expandableBadgeStylesheet.shimmerOverlay} pointerEvents="none">
      <MaskedView pointerEvents="none" style={nativeShimmerTrackStyle} maskElement={maskElement}>
        <View pointerEvents="none" style={nativeShimmerTrackStyle}>
          <Animated.View pointerEvents="none" style={nativeShimmerPeakCombinedStyle}>
            <NativeShimmerPeakSvg gradientId={gradientId} />
          </Animated.View>
        </View>
      </MaskedView>
    </View>
  );
});

function NativeShimmerPeakSvg({ gradientId }: { gradientId: string }) {
  return (
    <Svg width="100%" height="100%" preserveAspectRatio="none">
      <Defs>
        <SvgLinearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="0%">
          <Stop offset="0%" stopColor="#ffffff" stopOpacity={0} />
          <Stop offset="50%" stopColor="#ffffff" stopOpacity={1} />
          <Stop offset="100%" stopColor="#ffffff" stopOpacity={0} />
        </SvgLinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gradientId})`} />
    </Svg>
  );
}
export interface ExpandableBadgeLabelContext {
  /** Which layer is being drawn. The native mask needs plain shapes, not icons. */
  pass: "label" | "shimmer" | "mask";
  /** Text style for one segment. Different on each pass: visible, shimmer, or mask. */
  textStyle: StyleProp<TextStyle>;
  /**
   * Attach to the container that holds every segment, so the web shine is measured across
   * the whole label rather than restarting inside each part.
   */
  onFlowLayout?: (event: LayoutChangeEvent) => void;
  /**
   * Web shimmer layer only. Returns the gradient style for a segment whose left edge sits
   * `offsetX` into the flow. Use it together with `onFlowLayout` measurements.
   */
  buildSegmentShimmer?: (offsetX: number) => object | null;
}

interface ExpandableBadgeProps {
  label: string;
  secondaryLabel?: string;
  /** Sits between the labels and keeps its width while the secondary label truncates. Memoize it. */
  renderQualifier?: RenderQualifier;
  icon?: ComponentType<{ size?: number; color?: string }>;
  /**
   * Renders the label instead of the plain string. Group badges use it to interleave a
   * small icon between the parts of a summary.
   *
   * The badge calls this up to three times per label: once for the visible label, once for
   * the web shimmer layer, and once for the native shimmer mask. Segment the text the same
   * way every time so the layers stay aligned.
   */
  renderLabel?: (context: ExpandableBadgeLabelContext) => ReactNode;
  isExpanded: boolean;
  style?: StyleProp<ViewStyle>;
  onToggle?: () => void;
  onOpenFile?: () => void;
  /** Stops the running agent that owns this tool call (and its process). */
  onStop?: () => void;
  onDetailHoverChange?: (hovered: boolean) => void;
  renderDetails?: () => ReactNode;
  isLoading?: boolean;
  isError?: boolean;
  isLastInSequence?: boolean;
  disableOuterSpacing?: boolean;
  borderlessWhenExpanded?: boolean;
  /**
   * Expanded reasoning keeps the quiet "Pensei" row. The tool-detail fill and
   * border are what turned that sentence into a full-width gray card.
   */
  quietDetails?: boolean;
  testID?: string;
}

interface ExpandableBadgeSecondaryLabelProps {
  secondaryLabel?: string;
  secondaryLabelStyle: StyleProp<TextStyle>;
  shouldMeasureWebShimmer: boolean;
  onSecondaryLayout?: (event: LayoutChangeEvent) => void;
}

function ExpandableBadgeSecondaryLabel({
  secondaryLabel,
  secondaryLabelStyle,
  shouldMeasureWebShimmer,
  onSecondaryLayout,
}: ExpandableBadgeSecondaryLabelProps) {
  if (!secondaryLabel) {
    return null;
  }
  return (
    <Text
      style={secondaryLabelStyle}
      numberOfLines={1}
      onLayout={shouldMeasureWebShimmer ? onSecondaryLayout : undefined}
    >
      {secondaryLabel}
    </Text>
  );
}

interface ExpandableBadgeWebShimmerOverlayProps {
  label: string;
  secondaryLabel?: string;
  shimmerLabelTextStyle: StyleProp<TextStyle>;
  shimmerSecondaryTextStyle: StyleProp<TextStyle>;
  showOpenFileButton: boolean;
  renderLabel?: (context: ExpandableBadgeLabelContext) => ReactNode;
  buildSegmentShimmer?: (offsetX: number) => object | null;
  shimmerSegmentTextStyle?: StyleProp<TextStyle>;
}

function ExpandableBadgeWebShimmerOverlay({
  label,
  secondaryLabel,
  shimmerLabelTextStyle,
  shimmerSecondaryTextStyle,
  showOpenFileButton,
  renderLabel,
  buildSegmentShimmer,
  shimmerSegmentTextStyle,
}: ExpandableBadgeWebShimmerOverlayProps) {
  return (
    <View style={expandableBadgeStylesheet.shimmerOverlay} pointerEvents="none">
      {renderLabel ? (
        renderLabel({
          pass: "shimmer",
          textStyle: shimmerSegmentTextStyle ?? shimmerLabelTextStyle,
          ...(buildSegmentShimmer ? { buildSegmentShimmer } : {}),
        })
      ) : (
        <Text style={shimmerLabelTextStyle} numberOfLines={1}>
          {label}
        </Text>
      )}
      {secondaryLabel ? (
        <Text style={shimmerSecondaryTextStyle} numberOfLines={1}>
          {secondaryLabel}
        </Text>
      ) : null}
      {showOpenFileButton ? (
        <View style={expandableBadgeStylesheet.openFileButton}>
          <View style={expandableBadgeStylesheet.openFileButtonPlaceholderIcon} />
        </View>
      ) : null}
      {!secondaryLabel && !showOpenFileButton ? (
        <View style={expandableBadgeStylesheet.spacer} />
      ) : null}
    </View>
  );
}

interface ExpandableBadgeLabelRowProps {
  label: string;
  labelStyle: StyleProp<TextStyle>;
  secondaryLabel?: string;
  secondaryLabelStyle: StyleProp<TextStyle>;
  shouldMeasureWebShimmer: boolean;
  shouldMeasureNativeShimmer: boolean;
  isWebShimmer: boolean;
  isNativeShimmer: boolean;
  shimmerLabelTextStyle: StyleProp<TextStyle>;
  shimmerSecondaryTextStyle: StyleProp<TextStyle>;
  labelRowWidth: number;
  labelRowHeight: number;
  nativeShimmerPeakWidth: number;
  shimmerDuration: number;
  nativeGradientId: string;
  onLabelRowLayout: (event: LayoutChangeEvent) => void;
  onLabelLayout: (event: LayoutChangeEvent) => void;
  onSecondaryLayout: (event: LayoutChangeEvent) => void;
  renderLabel?: (context: ExpandableBadgeLabelContext) => ReactNode;
  buildSegmentShimmer?: (offsetX: number) => object | null;
  shimmerSegmentTextStyle?: StyleProp<TextStyle>;
  showOpenFileButton: boolean;
  isOpenFileHovered: boolean;
  onOpenFilePress: (event: GestureResponderEvent) => void;
  onOpenFileHoverIn: () => void;
  onOpenFileHoverOut: () => void;
  showStopButton: boolean;
  onStopPress: (event: GestureResponderEvent) => void;
}

function ExpandableBadgeLabelRow({
  label,
  labelStyle,
  renderLabel,
  secondaryLabel,
  secondaryLabelStyle,
  shouldMeasureWebShimmer,
  shouldMeasureNativeShimmer,
  isWebShimmer,
  isNativeShimmer,
  shimmerLabelTextStyle,
  shimmerSecondaryTextStyle,
  labelRowWidth,
  labelRowHeight,
  nativeShimmerPeakWidth,
  shimmerDuration,
  nativeGradientId,
  onLabelRowLayout,
  onLabelLayout,
  onSecondaryLayout,
  buildSegmentShimmer,
  shimmerSegmentTextStyle,
  showOpenFileButton,
  isOpenFileHovered,
  onOpenFilePress,
  onOpenFileHoverIn,
  onOpenFileHoverOut,
  showStopButton,
  onStopPress,
}: ExpandableBadgeLabelRowProps) {
  const { t } = useTranslation();
  return (
    <View
      style={expandableBadgeStylesheet.labelRow}
      onLayout={shouldMeasureNativeShimmer ? onLabelRowLayout : undefined}
    >
      {renderLabel ? (
        renderLabel({
          pass: "label",
          textStyle: labelStyle,
          ...(shouldMeasureWebShimmer ? { onFlowLayout: onLabelLayout } : {}),
        })
      ) : (
        <Text
          style={labelStyle}
          numberOfLines={1}
          onLayout={shouldMeasureWebShimmer ? onLabelLayout : undefined}
        >
          {label}
        </Text>
      )}
      <ExpandableBadgeSecondaryLabel
        secondaryLabel={secondaryLabel}
        secondaryLabelStyle={secondaryLabelStyle}
        shouldMeasureWebShimmer={shouldMeasureWebShimmer}
        onSecondaryLayout={onSecondaryLayout}
      />
      {showOpenFileButton ? (
        <Pressable
          onPress={onOpenFilePress}
          onHoverIn={onOpenFileHoverIn}
          onHoverOut={onOpenFileHoverOut}
          accessibilityRole="button"
          accessibilityLabel={t("message.actions.openFile")}
          testID="tool-call-open-file"
          style={expandableBadgeStylesheet.openFileButton}
          hitSlop={6}
        >
          <ThemedFileSymlinkIcon
            size={14}
            uniProps={isOpenFileHovered ? foregroundColorMapping : foregroundMutedColorMapping}
          />
        </Pressable>
      ) : null}
      {showStopButton ? (
        <Pressable
          onPress={onStopPress}
          accessibilityRole="button"
          accessibilityLabel={t("message.actions.stopTool")}
          testID="tool-call-stop"
          style={expandableBadgeStylesheet.openFileButton}
          hitSlop={6}
        >
          <ThemedSquareIcon size={12} uniProps={foregroundColorMapping} />
        </Pressable>
      ) : null}
      {isWebShimmer ? (
        <ExpandableBadgeWebShimmerOverlay
          label={label}
          secondaryLabel={secondaryLabel}
          shimmerLabelTextStyle={shimmerLabelTextStyle}
          shimmerSecondaryTextStyle={shimmerSecondaryTextStyle}
          showOpenFileButton={showOpenFileButton}
          renderLabel={renderLabel}
          buildSegmentShimmer={buildSegmentShimmer}
          shimmerSegmentTextStyle={shimmerSegmentTextStyle}
        />
      ) : null}
      {isNativeShimmer ? (
        <NativeExpandableBadgeShimmer
          label={label}
          secondaryLabel={secondaryLabel}
          rowWidth={labelRowWidth}
          rowHeight={labelRowHeight}
          peakWidth={nativeShimmerPeakWidth}
          durationSeconds={shimmerDuration}
          gradientId={nativeGradientId}
          renderLabel={renderLabel}
        />
      ) : null}
    </View>
  );
}

// HACK: lucide ships every icon inside a 24×24 viewBox where the path
// doesn't touch the edges — there's per-icon internal padding. The layout
// already places the SVG element's box on the rail, but the visible glyph
// inside the SVG sits inset by a few pixels (and the inset amount differs
// per icon — chevron-right paints only in the right half of its viewBox,
// regular tool icons paint roughly the full viewBox minus ~1 unit margin).
//
// Lucide has no viewBox knob, so the only way to nudge the visible glyph
// flush with the rail is a per-icon negative margin. Cosmetic; not exact —
// every lucide icon has slightly different padding and we're not measuring
// each one. Two buckets is the compromise:
//   - LUCIDE_TOOL_ICON_NUDGE_LEFT: regular tool icons (path mostly fills
//     the viewBox); needs ~1px left shift.
//   - LUCIDE_CHEVRON_NUDGE_LEFT: chevron-right (path in right half of
//     viewBox, and we scale it 1.3×); needs ~4px left shift.
// If we ever want this exact, the principled fix is a custom <Svg> wrapper
// with a tight viewBox per icon — see option (2) in the design discussion.
const LUCIDE_TOOL_ICON_NUDGE_LEFT: ViewStyle = { marginLeft: -1 };
const LUCIDE_CHEVRON_NUDGE_LEFT: ViewStyle = { marginLeft: -4 };
// 1.3× the 12px tool icons. The chevron takes its size and direction from the icon itself because a
// scale or rotate transform inside a scroll view stops GPUI from compositing its scroll layer.
const DISCLOSURE_CHEVRON_SIZE = 15.6;

function renderExpandableBadgeIcon({
  isError,
  isActive,
  ThemedIcon,
}: {
  isError: boolean;
  isActive: boolean;
  ThemedIcon: ComponentType<{ size?: number; uniProps?: typeof foregroundColorMapping }> | null;
}): ReactNode {
  if (isError) {
    return (
      <View style={LUCIDE_TOOL_ICON_NUDGE_LEFT}>
        <ThemedTriangleAlertIcon size={12} opacity={0.8} uniProps={destructiveColorMapping} />
      </View>
    );
  }
  if (ThemedIcon) {
    return (
      <View style={LUCIDE_TOOL_ICON_NUDGE_LEFT}>
        <ThemedIcon
          size={12}
          uniProps={isActive ? foregroundColorMapping : mutedForegroundColorMapping}
        />
      </View>
    );
  }
  return null;
}

function renderExpandableBadgeIconSlot({
  showChevron,
  isExpanded,
  iconNode,
}: {
  showChevron: boolean;
  isExpanded: boolean;
  iconNode: ReactNode;
}): ReactNode {
  if (showChevron) {
    const Chevron = isExpanded ? ThemedChevronDownIcon : ThemedChevronRightIcon;
    return (
      <View style={LUCIDE_CHEVRON_NUDGE_LEFT}>
        <Chevron size={DISCLOSURE_CHEVRON_SIZE} uniProps={foregroundColorMapping} />
      </View>
    );
  }
  return iconNode;
}

function computeShimmerMetrics(input: {
  label: string;
  secondaryLabel: string | undefined;
  isLoading: boolean;
  labelRowWidth: number;
  labelRowHeight: number;
  labelOffsetX: number;
  labelWidth: number;
  secondaryOffsetX: number;
  secondaryWidth: number;
}) {
  const totalShimmerChars = input.label.trim().length + (input.secondaryLabel?.trim().length ?? 0);
  const shortTextDurationAdjustment = totalShimmerChars <= 12 ? 0.25 : 0;
  const shimmerDuration = Math.max(
    1,
    Math.min(2.3, 1.25 + totalShimmerChars * 0.008 - shortTextDurationAdjustment),
  );
  const nativeShimmerPeakWidth = Math.max(
    32,
    Math.min(120, input.labelRowWidth > 0 ? input.labelRowWidth * 0.28 : 0),
  );
  const isWebShimmer = input.isLoading && isWeb;
  // React Native Web only observes a node when onLayout exists at mount. Keep
  // measuring while idle so a retained badge has dimensions when it starts loading.
  const shouldMeasureWebShimmer = isWeb;
  const shouldMeasureNativeShimmer = input.isLoading && isNative;
  const isNativeShimmer =
    shouldMeasureNativeShimmer && input.labelRowWidth > 0 && input.labelRowHeight > 0;
  const webShimmerSpanStartX = input.labelOffsetX;
  const webShimmerSpanEndX = input.secondaryLabel
    ? input.secondaryOffsetX + input.secondaryWidth
    : input.labelOffsetX + input.labelWidth;
  const webShimmerSpanWidth = Math.max(1, webShimmerSpanEndX - webShimmerSpanStartX);
  const webShimmerPeakWidth = Math.max(42, Math.min(120, webShimmerSpanWidth * 0.22));
  const webShimmerTrackStart = webShimmerSpanStartX - webShimmerPeakWidth;
  const webShimmerTrackEnd = webShimmerSpanEndX;
  return {
    shimmerDuration,
    nativeShimmerPeakWidth,
    isWebShimmer,
    shouldMeasureWebShimmer,
    shouldMeasureNativeShimmer,
    isNativeShimmer,
    webShimmerPeakWidth,
    webShimmerTrackStart,
    webShimmerTrackEnd,
  };
}

function useDetailWheelPropagationBlocker(input: {
  detailWrapperRef: React.RefObject<View | null>;
  enabled: boolean;
}): void {
  const { detailWrapperRef, enabled } = input;
  useEffect(() => {
    if (!enabled) {
      return () => {};
    }
    const rawRef: unknown = detailWrapperRef.current;
    if (!(rawRef instanceof HTMLElement)) {
      return () => {};
    }
    const node = rawRef;
    const stopWheelPropagation = (event: WheelEvent) => {
      if (shouldStopDetailWheelPropagation(node, event)) {
        event.stopPropagation();
      }
    };
    node.addEventListener("wheel", stopWheelPropagation, { passive: true });
    return () => {
      node.removeEventListener("wheel", stopWheelPropagation);
    };
  }, [detailWrapperRef, enabled]);
}

const SHIMMER_GRADIENT =
  "linear-gradient(90deg, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.45) 24%, #ffffff 40%, #ffffff 60%, rgba(255, 255, 255, 0.45) 76%, rgba(255, 255, 255, 0) 100%)";

function buildShimmerTextStyle(input: {
  isWebShimmer: boolean;
  webShimmerPeakWidth: number;
  shimmerDuration: number;
  webShimmerTrackStart: number;
  webShimmerTrackEnd: number;
  offsetX: number;
}): object | null {
  if (!input.isWebShimmer) return null;
  return inlineUnistylesStyle({
    opacity: 1,
    color: "transparent",
    backgroundImage: SHIMMER_GRADIENT,
    backgroundSize: `${input.webShimmerPeakWidth}px 100%`,
    backgroundRepeat: "no-repeat",
    backgroundClip: "text",
    WebkitBackgroundClip: "text",
    WebkitTextFillColor: "transparent",
    animation: `${WEB_TOOLCALL_SHIMMER_ANIMATION_NAME} ${input.shimmerDuration}s linear infinite`,
    "--paseo-shimmer-start": `${input.webShimmerTrackStart - input.offsetX}px`,
    "--paseo-shimmer-end": `${input.webShimmerTrackEnd - input.offsetX}px`,
  });
}

function shouldShowStopButton(onStop: (() => void) | undefined, isLoading: boolean): boolean {
  return onStop !== undefined && isLoading;
}

function resolveDetailContent(
  hasDetailContent: boolean,
  isExpanded: boolean,
  renderDetails: (() => ReactNode) | undefined,
): ReactNode {
  if (!hasDetailContent || !isExpanded) {
    return null;
  }
  return renderDetails?.() ?? null;
}

function badgePointerHandler(enabled: boolean, handler: () => void): (() => void) | undefined {
  return enabled ? handler : undefined;
}

function resolveEffectiveToolCallDetail(
  detail: ToolCallDetail | undefined,
  args: unknown,
  result: unknown,
): ToolCallDetail | undefined {
  if (detail) {
    return detail;
  }
  if (args !== undefined || result !== undefined) {
    return {
      type: "unknown",
      input: args ?? null,
      output: result ?? null,
    };
  }
  return undefined;
}

interface DefaultExpandableBadgeLabelRowProps {
  label: string;
  labelStyle: StyleProp<TextStyle>;
  secondaryLabel?: string;
  secondaryLabelStyle: StyleProp<TextStyle>;
  renderQualifier?: RenderQualifier;
  qualifierPaint: QualifierPaint;
  isLoading: boolean;
  showStopButton: boolean;
  onStopPress: (event: GestureResponderEvent) => void;
}

function DefaultExpandableBadgeLabelRow({
  label,
  labelStyle,
  secondaryLabel,
  secondaryLabelStyle,
  renderQualifier,
  qualifierPaint,
  isLoading,
  showStopButton,
  onStopPress,
}: DefaultExpandableBadgeLabelRowProps) {
  const { t } = useTranslation();
  const measuring = useLabelMeasurements(isLoading);
  const restingSecondaryLabelStyle = useMemo(
    () => [expandableBadgeStylesheet.secondaryText, expandableBadgeStylesheet.secondaryLabel],
    [],
  );
  return (
    <View style={expandableBadgeStylesheet.labelRow} onLayout={measuring.onRowLayout}>
      <Text style={labelStyle} numberOfLines={1} onLayout={measuring.onLabelLayout}>
        {label}
      </Text>
      {renderQualifier ? (
        <View style={expandableBadgeStylesheet.qualifier}>{renderQualifier(qualifierPaint)}</View>
      ) : null}
      <ExpandableBadgeSecondaryLabel
        secondaryLabel={secondaryLabel}
        secondaryLabelStyle={secondaryLabelStyle}
        shouldMeasureWebShimmer={Boolean(measuring.onSecondaryLayout)}
        onSecondaryLayout={measuring.onSecondaryLayout}
      />
      {showStopButton ? (
        <Pressable
          onPress={onStopPress}
          accessibilityRole="button"
          accessibilityLabel={t("message.actions.stopTool")}
          testID="tool-call-stop"
          style={expandableBadgeStylesheet.openFileButton}
          hitSlop={6}
        >
          <ThemedSquareIcon size={12} uniProps={foregroundColorMapping} />
        </Pressable>
      ) : null}
      {isLoading ? (
        <LabelShimmer
          label={label}
          secondaryLabel={secondaryLabel}
          labelStyle={expandableBadgeStylesheet.label}
          secondaryLabelStyle={restingSecondaryLabelStyle}
          renderQualifier={renderQualifier}
          qualifierStyle={expandableBadgeStylesheet.qualifier}
          qualifierTextStyle={expandableBadgeStylesheet.secondaryText}
          measurements={measuring.measurements}
        />
      ) : null}
    </View>
  );
}

interface ExpandableBadgeDisclosureLabelProps extends ExpandableBadgeLabelRowProps {
  renderQualifier?: RenderQualifier;
  qualifierPaint: QualifierPaint;
  isLoading: boolean;
}

function ExpandableBadgeDisclosureLabel({
  renderLabel,
  renderQualifier,
  qualifierPaint,
  isLoading,
  ...labelRowProps
}: ExpandableBadgeDisclosureLabelProps) {
  if (renderLabel) {
    return (
      <ExpandableBadgeLabelRow
        {...labelRowProps}
        renderLabel={renderLabel}
        showOpenFileButton={false}
      />
    );
  }
  return (
    <DefaultExpandableBadgeLabelRow
      label={labelRowProps.label}
      labelStyle={labelRowProps.labelStyle}
      secondaryLabel={labelRowProps.secondaryLabel}
      secondaryLabelStyle={labelRowProps.secondaryLabelStyle}
      renderQualifier={renderQualifier}
      qualifierPaint={qualifierPaint}
      isLoading={isLoading}
      showStopButton={labelRowProps.showStopButton}
      onStopPress={labelRowProps.onStopPress}
    />
  );
}

export const ExpandableBadge = memo(function ExpandableBadge({
  label,
  style,
  secondaryLabel,
  renderQualifier,
  icon,
  renderLabel,
  isExpanded,
  onToggle,
  onOpenFile,
  onStop,
  onDetailHoverChange,
  renderDetails,
  isLoading = false,
  isError = false,
  isLastInSequence = false,
  disableOuterSpacing,
  borderlessWhenExpanded = false,
  quietDetails = false,
  testID,
}: ExpandableBadgeProps) {
  const { t } = useTranslation();
  const resolvedDisableOuterSpacing = useDisableOuterSpacing(disableOuterSpacing);
  const { finePointer } = usePointerCapabilities();
  const [isHovered, setIsHovered] = useState(false);
  const [isOpenFileHovered, setIsOpenFileHovered] = useState(false);
  const [isPressed, setIsPressed] = useState(false);
  const isInteractive = Boolean(onToggle);
  const hasDetailContent = Boolean(renderDetails);
  const showDetailChrome = isExpanded && !quietDetails;
  const detailContent = resolveDetailContent(hasDetailContent, isExpanded, renderDetails);
  const detailWrapperRef = useRef<View | null>(null);

  const handleHoverIn = useCallback(() => setIsHovered(true), []);
  const handleHoverOut = useCallback(() => {
    setIsHovered(false);
    setIsPressed(false);
  }, []);
  const handlePressIn = useCallback(() => setIsPressed(true), []);
  const handlePressOut = useCallback(() => setIsPressed(false), []);
  const handleDetailHoverIn = useCallback(() => onDetailHoverChange?.(true), [onDetailHoverChange]);
  const handleDetailHoverOut = useCallback(
    () => onDetailHoverChange?.(false),
    [onDetailHoverChange],
  );
  const handleOpenFilePress = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation?.();
      onOpenFile?.();
    },
    [onOpenFile],
  );
  const handleOpenFileHoverIn = useCallback(() => setIsOpenFileHovered(true), []);
  const handleOpenFileHoverOut = useCallback(() => setIsOpenFileHovered(false), []);
  const handleStopPress = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation?.();
      onStop?.();
    },
    [onStop],
  );

  const nativeGradientIdRef = useRef(
    `shimmer-gradient-${Math.random().toString(36).substring(2, 9)}`,
  );
  const [labelRowWidth, setLabelRowWidth] = useState(0);
  const [labelRowHeight, setLabelRowHeight] = useState(0);
  const [labelOffsetX, setLabelOffsetX] = useState(0);
  const [labelWidth, setLabelWidth] = useState(0);
  const [secondaryOffsetX, setSecondaryOffsetX] = useState(0);
  const [secondaryWidth, setSecondaryWidth] = useState(0);

  const {
    shimmerDuration,
    nativeShimmerPeakWidth,
    isWebShimmer,
    shouldMeasureWebShimmer,
    shouldMeasureNativeShimmer,
    isNativeShimmer,
    webShimmerPeakWidth,
    webShimmerTrackStart,
    webShimmerTrackEnd,
  } = computeShimmerMetrics({
    label,
    secondaryLabel,
    isLoading,
    labelRowWidth,
    labelRowHeight,
    labelOffsetX,
    labelWidth,
    secondaryOffsetX,
    secondaryWidth,
  });

  const handleLabelRowLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (!shouldMeasureNativeShimmer) {
        return;
      }
      const { width, height } = event.nativeEvent.layout;
      setLabelRowWidth((previous) => (Math.abs(previous - width) > 0.5 ? width : previous));
      setLabelRowHeight((previous) => (Math.abs(previous - height) > 0.5 ? height : previous));
    },
    [shouldMeasureNativeShimmer],
  );

  const handleLabelLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (!shouldMeasureWebShimmer) {
        return;
      }
      const { x, width } = event.nativeEvent.layout;
      setLabelOffsetX((previous) => (Math.abs(previous - x) > 0.5 ? x : previous));
      setLabelWidth((previous) => (Math.abs(previous - width) > 0.5 ? width : previous));
    },
    [shouldMeasureWebShimmer],
  );

  const handleSecondaryLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (!shouldMeasureWebShimmer || !secondaryLabel) {
        return;
      }
      const { x, width } = event.nativeEvent.layout;
      setSecondaryOffsetX((previous) => (Math.abs(previous - x) > 0.5 ? x : previous));
      setSecondaryWidth((previous) => (Math.abs(previous - width) > 0.5 ? width : previous));
    },
    [shouldMeasureWebShimmer, secondaryLabel],
  );

  useEffect(() => {
    if (!isWebShimmer) {
      return;
    }
    ensureWebToolCallShimmerKeyframes();
  }, [isWebShimmer]);

  useDetailWheelPropagationBlocker({
    detailWrapperRef,
    enabled: !isNative && isExpanded && hasDetailContent,
  });

  const shimmerLabelStyle = useMemo<StyleProp<TextStyle>>(
    () =>
      buildShimmerTextStyle({
        isWebShimmer,
        webShimmerPeakWidth,
        shimmerDuration,
        webShimmerTrackStart,
        webShimmerTrackEnd,
        offsetX: labelOffsetX,
      }),
    [
      isWebShimmer,
      webShimmerPeakWidth,
      shimmerDuration,
      webShimmerTrackStart,
      webShimmerTrackEnd,
      labelOffsetX,
    ],
  );

  const shimmerSecondaryStyle = useMemo<StyleProp<TextStyle>>(
    () =>
      buildShimmerTextStyle({
        isWebShimmer,
        webShimmerPeakWidth,
        shimmerDuration,
        webShimmerTrackStart,
        webShimmerTrackEnd,
        offsetX: secondaryOffsetX,
      }),
    [
      isWebShimmer,
      webShimmerPeakWidth,
      shimmerDuration,
      webShimmerTrackStart,
      webShimmerTrackEnd,
      secondaryOffsetX,
    ],
  );

  const containerStyle = useMemo(
    () => [
      expandableBadgeStylesheet.container,
      !resolvedDisableOuterSpacing &&
        (isLastInSequence
          ? expandableBadgeStylesheet.containerLastInSequence
          : expandableBadgeStylesheet.containerSpacing),
      style,
    ],
    [isLastInSequence, resolvedDisableOuterSpacing, style],
  );

  const pressableStyle = useMemo(
    () => [
      expandableBadgeStylesheet.pressable,
      isPressed && isInteractive ? expandableBadgeStylesheet.pressablePressed : null,
      showDetailChrome && expandableBadgeStylesheet.pressableExpanded,
      showDetailChrome &&
        (borderlessWhenExpanded
          ? expandableBadgeStylesheet.pressableExpandedDetached
          : expandableBadgeStylesheet.pressableExpandedAttached),
    ],
    [borderlessWhenExpanded, isInteractive, isPressed, showDetailChrome],
  );

  const detailWrapperStyle = useMemo(
    () => [
      expandableBadgeStylesheet.detailWrapper,
      (borderlessWhenExpanded || quietDetails) && expandableBadgeStylesheet.detailWrapperBorderless,
    ],
    [borderlessWhenExpanded, quietDetails],
  );

  const accessibilityState = useMemo(
    () => (isInteractive ? { expanded: isExpanded } : undefined),
    [isExpanded, isInteractive],
  );

  const isActive = isHovered || showDetailChrome;

  const labelStyle = useMemo(
    () => [
      expandableBadgeStylesheet.label,
      !secondaryLabel && expandableBadgeStylesheet.labelShrinkable,
      isActive && expandableBadgeStylesheet.labelActive,
      isLoading && expandableBadgeStylesheet.labelLoading,
    ],
    [isActive, isLoading, secondaryLabel],
  );

  const secondaryTextStyle = useMemo(
    () => [
      expandableBadgeStylesheet.secondaryText,
      isActive && expandableBadgeStylesheet.secondaryTextActive,
    ],
    [isActive],
  );

  const secondaryLabelStyle = useMemo(
    () => [...secondaryTextStyle, expandableBadgeStylesheet.secondaryLabel],
    [secondaryTextStyle],
  );

  const qualifierPaint = useMemo<QualifierPaint>(
    () => ({
      textStyle: secondaryTextStyle,
      iconColorMapping: isActive ? foregroundColorMapping : foregroundMutedColorMapping,
    }),
    [isActive, secondaryTextStyle],
  );

  const shimmerLabelTextStyle = useMemo(
    () => [
      expandableBadgeStylesheet.label,
      isLoading && expandableBadgeStylesheet.labelLoading,
      expandableBadgeStylesheet.shimmerText,
      shimmerLabelStyle,
    ],
    [isLoading, shimmerLabelStyle],
  );

  const shimmerSecondaryTextStyle = useMemo(
    () => [
      expandableBadgeStylesheet.secondaryLabel,
      expandableBadgeStylesheet.shimmerText,
      shimmerSecondaryStyle,
    ],
    [shimmerSecondaryStyle],
  );

  // Segmented labels need one gradient per segment, each shifted by its own position in
  // the flow, so the shine crosses the row instead of restarting inside every part.
  const buildSegmentShimmer = useCallback(
    (offsetX: number) =>
      buildShimmerTextStyle({
        isWebShimmer,
        webShimmerPeakWidth,
        shimmerDuration,
        webShimmerTrackStart,
        webShimmerTrackEnd,
        offsetX: labelOffsetX + offsetX,
      }),
    [
      isWebShimmer,
      labelOffsetX,
      shimmerDuration,
      webShimmerPeakWidth,
      webShimmerTrackEnd,
      webShimmerTrackStart,
    ],
  );

  const shimmerSegmentTextStyle = useMemo(
    () => [
      expandableBadgeStylesheet.label,
      isLoading && expandableBadgeStylesheet.labelLoading,
      expandableBadgeStylesheet.shimmerText,
    ],
    [isLoading],
  );

  const ThemedIcon = useMemo(() => (icon ? withUnistyles(icon) : null), [icon]);
  const iconNode = renderExpandableBadgeIcon({ isError, isActive, ThemedIcon });
  const iconSlotNode = renderExpandableBadgeIconSlot({
    showChevron: isInteractive && isActive,
    isExpanded,
    iconNode,
  });

  const pressHandlers = isInteractive
    ? {
        onPress: onToggle,
        onPressIn: handlePressIn,
        onPressOut: handlePressOut,
        accessibilityRole: "button" as const,
      }
    : {};

  const allowsBadgePointerHover = finePointer || isWeb;
  const showOpenFileButton = Boolean(onOpenFile && isHovered);
  const showStopButton = shouldShowStopButton(onStop, isLoading);

  return (
    <View
      style={containerStyle}
      testID={testID}
      onPointerEnter={badgePointerHandler(allowsBadgePointerHover, handleHoverIn)}
      onPointerLeave={badgePointerHandler(allowsBadgePointerHover, handleHoverOut)}
    >
      <View style={[pressableStyle, expandableBadgeStylesheet.headerRow]}>
        <Pressable
          {...pressHandlers}
          disabled={!isInteractive}
          accessibilityState={accessibilityState}
          style={expandableBadgeStylesheet.disclosureButton}
        >
          <View style={expandableBadgeStylesheet.iconBadge}>{iconSlotNode}</View>
          <ExpandableBadgeDisclosureLabel
            renderLabel={renderLabel}
            label={label}
            labelStyle={labelStyle}
            buildSegmentShimmer={buildSegmentShimmer}
            shimmerSegmentTextStyle={shimmerSegmentTextStyle}
            secondaryLabel={secondaryLabel}
            secondaryLabelStyle={secondaryLabelStyle}
            shouldMeasureWebShimmer={shouldMeasureWebShimmer}
            shouldMeasureNativeShimmer={shouldMeasureNativeShimmer}
            isWebShimmer={isWebShimmer}
            isNativeShimmer={isNativeShimmer}
            shimmerLabelTextStyle={shimmerLabelTextStyle}
            shimmerSecondaryTextStyle={shimmerSecondaryTextStyle}
            labelRowWidth={labelRowWidth}
            labelRowHeight={labelRowHeight}
            nativeShimmerPeakWidth={nativeShimmerPeakWidth}
            shimmerDuration={shimmerDuration}
            nativeGradientId={nativeGradientIdRef.current}
            onLabelRowLayout={handleLabelRowLayout}
            onLabelLayout={handleLabelLayout}
            onSecondaryLayout={handleSecondaryLayout}
            isOpenFileHovered={isOpenFileHovered}
            onOpenFilePress={handleOpenFilePress}
            onOpenFileHoverIn={handleOpenFileHoverIn}
            onOpenFileHoverOut={handleOpenFileHoverOut}
            renderQualifier={renderQualifier}
            qualifierPaint={qualifierPaint}
            isLoading={isLoading}
            showOpenFileButton={showOpenFileButton}
            showStopButton={showStopButton}
            onStopPress={handleStopPress}
          />
        </Pressable>
        {showOpenFileButton ? (
          <Pressable
            onPress={handleOpenFilePress}
            onHoverIn={handleOpenFileHoverIn}
            onHoverOut={handleOpenFileHoverOut}
            accessibilityRole="button"
            accessibilityLabel={t("message.actions.openFile")}
            testID="tool-call-open-file"
            style={expandableBadgeStylesheet.openFileButton}
            hitSlop={6}
          >
            <ThemedFileSymlinkIcon
              size={14}
              uniProps={isOpenFileHovered ? foregroundColorMapping : foregroundMutedColorMapping}
            />
          </Pressable>
        ) : null}
      </View>
      {detailContent ? (
        <Pressable
          ref={detailWrapperRef}
          style={detailWrapperStyle}
          onHoverIn={handleDetailHoverIn}
          onHoverOut={handleDetailHoverOut}
        >
          {detailContent}
        </Pressable>
      ) : null}
    </View>
  );
}, areExpandableBadgePropsEqual);

function areExpandableBadgePropsEqual(previous: ExpandableBadgeProps, next: ExpandableBadgeProps) {
  if (previous.label !== next.label) return false;
  if (previous.secondaryLabel !== next.secondaryLabel) return false;
  if (previous.renderLabel !== next.renderLabel) return false;
  if (previous.renderQualifier !== next.renderQualifier) return false;
  if (previous.icon !== next.icon) return false;
  if (previous.isExpanded !== next.isExpanded) return false;
  if (previous.style !== next.style) return false;
  if (previous.isLoading !== next.isLoading) return false;
  if (previous.isError !== next.isError) return false;
  if (previous.isLastInSequence !== next.isLastInSequence) return false;
  if (previous.disableOuterSpacing !== next.disableOuterSpacing) return false;
  if (previous.borderlessWhenExpanded !== next.borderlessWhenExpanded) return false;
  if (previous.quietDetails !== next.quietDetails) return false;
  if (previous.testID !== next.testID) return false;
  if (previous.onToggle !== next.onToggle) return false;
  if (previous.onOpenFile !== next.onOpenFile) return false;
  if (previous.onStop !== next.onStop) return false;
  if (previous.onDetailHoverChange !== next.onDetailHoverChange) return false;
  if (previous.renderDetails !== next.renderDetails) return false;
  return true;
}

interface ToolCallProps {
  agentMessage?: AgentMessage;
  serverId?: string;
  toolName: string;
  mcp?: McpToolIdentity;
  args?: unknown;
  result?: unknown;
  error?: unknown;
  status: "executing" | "running" | "completed" | "failed" | "canceled";
  detail?: ToolCallDetail;
  cwd?: string;
  metadata?: Record<string, unknown>;
  isLastInSequence?: boolean;
  disableOuterSpacing?: boolean;
  onInlineDetailsHoverChange?: (hovered: boolean) => void;
  onInlineDetailsExpandedChange?: (expanded: boolean) => void;
  onOpenFilePath?: (filePath: string) => void;
  /** Stops the running agent that owns this tool call. */
  onStop?: () => void;
  defaultExpanded?: boolean;
  forceInline?: boolean;
  maxDetailHeight?: number;
  itemId: string;
  /** Shown as its own row rather than inside a tool call group. */
  standalone?: boolean;
  /** Replaces the derived label. Reasoning badges use it to show their own title. */
  labelOverride?: string;
  /** Replaces the derived summary, such as a reasoning block's duration. */
  secondaryLabelOverride?: string;
  /** Identify the call on its daemon, to fetch the whole call when the row is a preview. */
  agentId?: string;
  callId?: string;
  turnId?: string;
  /** The page sent this call with its outputs cut; opening it fetches the whole call. */
  detailPreview?: boolean;
}

/** A preview always has more to show: the whole call is fetched when it opens. */
function canOpenToolCallDetails(
  hasDetails: boolean,
  fullDetailKey: ToolCallFullDetailKey | null,
): boolean {
  return hasDetails || fullDetailKey !== null;
}

function resolveToolCallFullDetailKey(input: {
  detailPreview?: boolean;
  serverId?: string;
  agentId?: string;
  callId?: string;
  turnId?: string;
}): ToolCallFullDetailKey | null {
  if (!input.detailPreview || !input.serverId || !input.agentId || !input.callId) {
    return null;
  }
  return {
    serverId: input.serverId,
    agentId: input.agentId,
    callId: input.callId,
    ...(input.turnId ? { turnId: input.turnId } : {}),
  };
}

function resolveThinkingBody(toolName: string, args: unknown): string | null {
  if (toolName === "thinking" && typeof args === "string") {
    return args;
  }
  return null;
}

function toolCallToggleHandler(
  canToggle: boolean,
  handleToggle: () => void,
): (() => void) | undefined {
  return canToggle ? handleToggle : undefined;
}

function toolCallRenderDetails(
  showDetails: boolean,
  renderDetails: () => ReactNode,
): (() => ReactNode) | undefined {
  return showDetails ? renderDetails : undefined;
}

function isToolCallExpanded(hasMcpApp: boolean, inline: boolean, expanded: boolean): boolean {
  return hasMcpApp ? inline : inline && expanded;
}

interface ToolCallInlineDetailsInput {
  shouldRenderInline: boolean;
  thinkingBody: string | null;
  showMcpApp: boolean;
  mcpAppHtml: string | null;
  mcpAppInput: unknown;
  mcpAppResult: unknown;
  mcpToolName: string;
  fullDetailKey: ToolCallFullDetailKey | null;
  toolName: string;
  mcp?: McpToolIdentity;
  status: ToolCallProps["status"];
  detail: ToolCallDetail | undefined;
  errorText?: string;
  maxDetailHeight: number;
  showLoadingSkeleton: boolean;
}

function renderToolCallInlineDetails(input: ToolCallInlineDetailsInput): ReactNode {
  if (!input.shouldRenderInline) return null;
  if (input.thinkingBody !== null) {
    if (!input.thinkingBody.trim()) return null;
    return (
      <Text selectable style={expandableBadgeStylesheet.thinkingBody}>
        {input.thinkingBody}
      </Text>
    );
  }
  if (input.showMcpApp && input.mcpAppHtml) {
    return (
      <View style={expandableBadgeStylesheet.mcpAppFrame}>
        <McpAppFrame
          html={input.mcpAppHtml}
          input={input.mcpAppInput}
          result={input.mcpAppResult}
          toolName={input.mcpToolName}
        />
      </View>
    );
  }
  if (input.fullDetailKey) {
    return (
      <ToolCallFullDetails
        fetchKey={input.fullDetailKey}
        toolName={input.toolName}
        status={input.status}
        previewDetail={input.detail}
        errorText={input.errorText}
        maxHeight={input.maxDetailHeight}
        mcpAppFrameStyle={expandableBadgeStylesheet.mcpAppFrame}
      />
    );
  }
  return (
    <ToolCallDetailsContent
      borderless
      toolName={input.toolName}
      mcp={input.mcp}
      detail={input.detail}
      errorText={input.errorText}
      maxHeight={input.maxDetailHeight}
      showLoadingSkeleton={input.showLoadingSkeleton}
    />
  );
}

export const ToolCall = memo(function ToolCall({
  serverId,
  toolName,
  mcp,
  args,
  result,
  error,
  status,
  detail,
  cwd,
  metadata,
  isLastInSequence = false,
  disableOuterSpacing,
  onInlineDetailsHoverChange,
  onInlineDetailsExpandedChange,
  onOpenFilePath,
  onStop,
  defaultExpanded,
  forceInline = false,
  maxDetailHeight = 400,
  itemId,
  standalone = true,
  labelOverride,
  secondaryLabelOverride,
  agentId,
  callId,
  turnId,
  detailPreview,
}: ToolCallProps) {
  const { openToolCall } = useToolCallSheet();
  const fullDetailKey = useMemo(
    () => resolveToolCallFullDetailKey({ detailPreview, serverId, agentId, callId, turnId }),
    [detailPreview, serverId, agentId, callId, turnId],
  );
  const { expanded: isExpanded, toggle: toggleExpanded } = useToolCallExpanded({
    callId: itemId,
    defaultExpanded: defaultExpanded ?? false,
    standalone,
  });
  const mcpAppHtml = useMcpAppHtml({ serverId, agentId, metadata });
  const mcpToolName = readMcpToolName(metadata, toolName);

  const isMobile = useIsCompactFormFactor();
  const shouldRenderInline = !isMobile || forceInline;
  const hold = useDisclosureHold();

  const effectiveDetail = useMemo(
    () => resolveEffectiveToolCallDetail(detail, args, result),
    [detail, args, result],
  );

  const { input: mcpAppInput } = readUnknownDetail(effectiveDetail);
  const mcpAppResult = readMcpAppResult(metadata) ?? readUnknownDetail(effectiveDetail).result;
  const showMcpApp = shouldRenderMcpApp(mcpAppHtml, status, mcpAppResult);

  const presentation = useToolCallPresentation({
    serverId,
    toolName,
    mcp,
    status,
    error: error ?? null,
    detail: effectiveDetail,
    metadata,
    cwd,
  });
  const handleOpenFile = useMemo(() => {
    const openFilePath = presentation.openFilePath;
    if (!openFilePath || !onOpenFilePath) {
      return undefined;
    }
    return () => onOpenFilePath(openFilePath);
  }, [presentation.openFilePath, onOpenFilePath]);

  const handleToggle = useCallback(() => {
    if (!shouldRenderInline) {
      openToolCall({
        toolName,
        mcp,
        displayName: presentation.displayName,
        summary: presentation.summary,
        detail: presentation.detail,
        errorText: presentation.errorText,
        icon: presentation.icon,
        showLoadingSkeleton: presentation.isLoadingDetails,
        ...(fullDetailKey ? { fullDetail: { fetchKey: fullDetailKey, status } } : {}),
      });
    } else {
      hold(toggleExpanded);
    }
  }, [
    hold,
    shouldRenderInline,
    toggleExpanded,
    openToolCall,
    fullDetailKey,
    status,
    toolName,
    mcp,
    presentation.detail,
    presentation.displayName,
    presentation.summary,
    presentation.errorText,
    presentation.icon,
    presentation.isLoadingDetails,
  ]);

  useEffect(() => {
    if (!onInlineDetailsHoverChange || !shouldRenderInline || isExpanded) {
      return;
    }
    onInlineDetailsHoverChange(false);
  }, [isExpanded, shouldRenderInline, onInlineDetailsHoverChange]);

  useEffect(() => {
    if (!onInlineDetailsExpandedChange) {
      return;
    }
    if (!shouldRenderInline) {
      onInlineDetailsExpandedChange(false);
      return;
    }
    onInlineDetailsExpandedChange(isExpanded);
  }, [isExpanded, shouldRenderInline, onInlineDetailsExpandedChange]);

  useEffect(() => {
    if (!onInlineDetailsExpandedChange) {
      return () => {};
    }
    return () => {
      onInlineDetailsExpandedChange(false);
    };
  }, [onInlineDetailsExpandedChange]);

  // A thought is the sentence under "Pensei". ToolCallDetailsContent draws that sentence
  // inside the tool-output card (fill, border, full width).
  const thinkingBody = resolveThinkingBody(toolName, args);
  const renderDetails = useCallback(
    () =>
      renderToolCallInlineDetails({
        shouldRenderInline,
        thinkingBody,
        showMcpApp,
        mcpAppHtml,
        mcpAppInput,
        mcpAppResult,
        mcpToolName,
        fullDetailKey,
        toolName,
        mcp,
        status,
        detail: presentation.detail,
        errorText: presentation.errorText,
        maxDetailHeight,
        showLoadingSkeleton: presentation.isLoadingDetails,
      }),
    [
      shouldRenderInline,
      fullDetailKey,
      status,
      thinkingBody,
      showMcpApp,
      mcpAppHtml,
      mcpAppInput,
      mcpAppResult,
      mcpToolName,
      toolName,
      mcp,
      presentation.detail,
      presentation.errorText,
      presentation.isLoadingDetails,
      maxDetailHeight,
    ],
  );

  if (presentation.isPlan && effectiveDetail?.type === "plan") {
    return (
      <PlanCard
        text={effectiveDetail.text}
        outcome={presentation.planOutcome}
        testID="timeline-plan-card"
        disableOuterSpacing={disableOuterSpacing}
      />
    );
  }

  const canOpenDetails = canOpenToolCallDetails(presentation.canOpenDetails, fullDetailKey);

  return (
    <ExpandableBadge
      testID="tool-call-badge"
      label={labelOverride ?? presentation.displayName}
      secondaryLabel={secondaryLabelOverride ?? presentation.summary}
      renderQualifier={presentation.renderQualifier}
      icon={presentation.icon}
      isExpanded={isToolCallExpanded(showMcpApp, shouldRenderInline, isExpanded)}
      onToggle={toolCallToggleHandler(!showMcpApp && canOpenDetails, handleToggle)}
      onOpenFile={handleOpenFile}
      onStop={onStop}
      renderDetails={toolCallRenderDetails(
        showMcpApp || (canOpenDetails && shouldRenderInline),
        renderDetails,
      )}
      isLoading={status === "running" || status === "executing"}
      isError={status === "failed"}
      isLastInSequence={isLastInSequence}
      disableOuterSpacing={disableOuterSpacing}
      quietDetails={thinkingBody !== null}
      onDetailHoverChange={onInlineDetailsHoverChange}
    />
  );
}, areToolCallPropsEqual);

// Every prop that changes what the row shows. The inline-details callbacks are left out on
// purpose: they are recreated by parents and only report state upward.
const TOOL_CALL_COMPARED_PROPS = [
  "toolName",
  "mcp",
  "serverId",
  "agentMessage",
  "args",
  "result",
  "error",
  "status",
  "detail",
  "cwd",
  "metadata",
  "isLastInSequence",
  "disableOuterSpacing",
  "onOpenFilePath",
  "onStop",
  "defaultExpanded",
  "forceInline",
  "maxDetailHeight",
  "itemId",
  "standalone",
  "labelOverride",
  "secondaryLabelOverride",
  "agentId",
  "callId",
  "turnId",
  "detailPreview",
] as const satisfies readonly (keyof ToolCallProps)[];

function areToolCallPropsEqual(previous: ToolCallProps, next: ToolCallProps) {
  return TOOL_CALL_COMPARED_PROPS.every((key) => previous[key] === next[key]);
}
