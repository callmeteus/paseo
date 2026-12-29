import { forwardRef, useCallback, type ComponentProps } from "react";
import { Text, View, type PressableStateCallbackType } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import { ComboboxTrigger } from "@/components/ui/combobox-trigger";
import { toolbarContentSlot, toolbarSlot } from "@/components/ui/control-geometry";
import { useComposerControlLayout } from "@/composer/agent-controls/layout-context";
import { ComposerToolbarGlyph } from "@/composer/agent-controls/glyph";
import type { AgentControlIcon } from "@/agent-controls/icons";
import { ICON_SIZE } from "@/styles/theme";

const ThemedChevronDown = withUnistyles(ChevronDown);
const chevronColorMapping = (theme: { colors: { foregroundMuted: string } }) => ({
  color: theme.colors.foregroundMuted,
});

type AgentControlTriggerProps = Omit<
  ComponentProps<typeof ComboboxTrigger>,
  "accessibilityLabel" | "block" | "children" | "chevron" | "onPress" | "style"
> & {
  icon: AgentControlIcon;
  iconColor?: string;
  surface: "toolbar" | "sheet";
  label: string;
  value?: string;
  showToolbarLabel?: boolean;
  showCaret?: boolean;
  open?: boolean;
  onPress: () => void;
  accessibilityLabel: string;
};

export interface AgentControlTriggerFaceProps {
  icon: AgentControlIcon;
  iconColor?: string;
  surface: "toolbar" | "sheet";
  label: string;
  value?: string;
  showToolbarLabel?: boolean;
  /** Sheet rows name the field and put the current choice on the right. */
  showSheetValue?: boolean;
  /** A caret painted with the label. Combobox triggers use their own chevron instead. */
  inlineCaret?: boolean;
}

/** The icon and label shared by every composer toolbar and sheet control. */
export function AgentControlTriggerFace({
  icon: Icon,
  iconColor,
  surface,
  label,
  value,
  showToolbarLabel = true,
  showSheetValue = true,
  inlineCaret = false,
}: AgentControlTriggerFaceProps) {
  const { glyphs } = useComposerControlLayout();
  const glyphRole = showToolbarLabel ? "label" : "icon";
  const glyph = glyphs[glyphRole];
  const isSheet = surface === "sheet";
  const toolbarIconColor =
    glyph.tone === "foreground" ? styles.iconColorForeground.color : styles.iconColor.color;
  const resolvedIconColor = iconColor ?? (isSheet ? styles.iconColor.color : toolbarIconColor);
  const showValue = isSheet ? showSheetValue : showToolbarLabel;

  return (
    <>
      {isSheet ? (
        <View style={styles.sheetGlyph}>
          <Icon size={16} color={resolvedIconColor} />
        </View>
      ) : (
        <ComposerToolbarGlyph role={glyphRole}>
          <Icon size={glyph.size} strokeWidth={glyph.strokeWidth} color={resolvedIconColor} />
        </ComposerToolbarGlyph>
      )}
      {isSheet ? (
        <Text style={styles.sheetLabel} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
      {showValue ? (
        <Text style={isSheet ? styles.sheetValue : styles.toolbarValue} numberOfLines={1}>
          {value ?? label}
        </Text>
      ) : null}
      {inlineCaret ? (
        <View style={styles.chevron}>
          <ThemedChevronDown size={ICON_SIZE.sm} uniProps={chevronColorMapping} />
        </View>
      ) : null}
    </>
  );
}

/** Pressable chrome for a composer control. Menu triggers use the same box as the combobox ones. */
export function useAgentControlTriggerStyle({
  surface,
  showToolbarLabel = true,
  open = false,
  disabled = false,
}: {
  surface: "toolbar" | "sheet";
  showToolbarLabel?: boolean;
  open?: boolean;
  disabled?: boolean;
}) {
  const isSheet = surface === "sheet";
  return useCallback(
    ({ pressed, hovered = false }: PressableStateCallbackType & { hovered?: boolean }) => [
      isSheet ? styles.sheetRow : styles.toolbarControl,
      !isSheet && !showToolbarLabel && styles.toolbarIconOnly,
      hovered && (isSheet ? styles.sheetRowInteractive : styles.hovered),
      (pressed || open) && (isSheet ? styles.sheetRowInteractive : styles.pressed),
      disabled && styles.disabled,
    ],
    [disabled, isSheet, open, showToolbarLabel],
  );
}

export const AgentControlTrigger = forwardRef<View, AgentControlTriggerProps>(
  function AgentControlTrigger(
    {
      icon,
      iconColor,
      surface,
      label,
      value,
      showToolbarLabel = true,
      showCaret = false,
      open = false,
      disabled = false,
      onPress,
      accessibilityLabel,
      testID,
      ...triggerProps
    },
    ref,
  ) {
    const triggerStyle = useAgentControlTriggerStyle({
      surface,
      showToolbarLabel,
      open,
      disabled: Boolean(disabled),
    });

    return (
      <ComboboxTrigger
        {...triggerProps}
        ref={ref}
        collapsable={false}
        disabled={disabled}
        onPress={onPress}
        style={triggerStyle}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        testID={testID}
        chevron={showCaret ? undefined : null}
        block={surface === "sheet"}
      >
        <AgentControlTriggerFace
          icon={icon}
          iconColor={iconColor}
          surface={surface}
          label={label}
          value={value}
          showToolbarLabel={showToolbarLabel}
        />
      </ComboboxTrigger>
    );
  },
);

const styles = StyleSheet.create((theme) => ({
  toolbarControl: {
    minWidth: 0,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    ...toolbarContentSlot(),
    borderRadius: theme.borderRadius.full,
    backgroundColor: "transparent",
  },
  toolbarIconOnly: {
    ...toolbarSlot(),
    flexShrink: 0,
    paddingHorizontal: 0,
    justifyContent: "center",
  },
  toolbarValue: {
    minWidth: 0,
    flexShrink: 1,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
  },
  sheetRow: {
    minHeight: 44,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    marginHorizontal: -theme.spacing[1],
    paddingHorizontal: theme.spacing[4],
    borderRadius: theme.borderRadius["2xl"],
    backgroundColor: theme.colors.surface1,
  },
  sheetRowInteractive: {
    backgroundColor: theme.colors.surface2,
  },
  sheetGlyph: {
    width: 20,
    height: 20,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetLabel: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
  },
  sheetValue: {
    maxWidth: "45%",
    minWidth: 0,
    flexShrink: 1,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
  },
  hovered: {
    backgroundColor: theme.colors.surface2,
  },
  pressed: {
    backgroundColor: theme.colors.surface2,
  },
  disabled: {
    opacity: 0.5,
  },
  iconColor: {
    color: theme.colors.foregroundMuted,
  },
  iconColorForeground: {
    color: theme.colors.foreground,
  },
  chevron: {
    flexShrink: 0,
    transform: [{ translateY: 1 }],
  },
}));
