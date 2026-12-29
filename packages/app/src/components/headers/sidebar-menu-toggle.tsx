import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { WINDOW_NO_DRAG_DATASET } from "@/components/desktop/titlebar-drag-region";
import { HeaderToggleButton, headerIconSlotStyle } from "./header-toggle-button";
import { MenuAttentionBadge } from "./menu-attention-badge";
import { selectIsAgentListOpen, usePanelStore } from "@/stores/panel-store";
import { useIsCompactFormFactor } from "@/constants/layout";
import { getShortcutOs } from "@/utils/shortcut-platform";
import { useHasWindowChromeObstruction, useOwnsWindowChromeCorner } from "@/utils/desktop-window";
import { useEffectiveOverlay, useLeadingPresentation } from "@/shell-layout/provider";
import { Icon } from "@/components/ui/icon";
import { useIconButtonChromeScope } from "@/components/ui/icon-button-chrome";
import { ToolbarPill } from "@/components/ui/toolbar-chrome";
import { useMenuAttentionSummary } from "@/hooks/use-menu-attention-summary";
import type { MenuAttentionSummary } from "@/utils/menu-attention-summary";

interface SidebarMenuToggleProps {
  style?: StyleProp<ViewStyle>;
  tooltipSide?: "left" | "right" | "top" | "bottom";
  /** Wraps the rendered wide toggle in a 48pt `ToolbarPill` on touch (omits the pill when hidden). */
  pill?: boolean;
  pillTestID?: string;
  testID?: string;
  nativeID?: string;
}

function SidebarMenuToggleButton({
  isMobile,
  extraMutedIdleIcon = false,
  resolvedStyle,
  tooltipSide = "right",
  testID = "menu-button",
  nativeID = "menu-button",
  dataSet,
}: Omit<SidebarMenuToggleProps, "style"> & {
  isMobile: boolean;
  extraMutedIdleIcon?: boolean;
  resolvedStyle: StyleProp<ViewStyle>;
  dataSet?: Record<string, string>;
}) {
  const { t } = useTranslation();
  const isOpen = usePanelStore((state) => selectIsAgentListOpen(state, { isCompact: isMobile }));
  const toggleAgentListForLayout = usePanelStore((state) => state.toggleAgentListForLayout);
  const toggleShortcutKeys = useMemo(
    () => (getShortcutOs() === "mac" ? ["mod", "B"] : ["mod", "."]),
    [],
  );

  const handlePress = useCallback(() => {
    toggleAgentListForLayout({ isCompact: isMobile });
  }, [toggleAgentListForLayout, isMobile]);

  const accessibilityState = useMemo(() => ({ expanded: isOpen }), [isOpen]);
  const attention = useMenuAttentionSummary();
  const accessibilityLabel = menuAccessibilityLabel({
    isOpen,
    attention,
    openLabel: t("shell.menu.open"),
    closeLabel: t("shell.menu.close"),
    attentionLabel: t("shell.menu.attention", { count: attention.count }),
    runningLabel: t("shell.menu.running"),
  });

  return (
    <HeaderToggleButton
      onPress={handlePress}
      tooltipLabel={t("shell.menu.toggleSidebar")}
      tooltipKeys={toggleShortcutKeys}
      tooltipSide={tooltipSide}
      testID={testID}
      nativeID={nativeID}
      dataSet={dataSet}
      style={resolvedStyle}
      accessible
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={accessibilityState}
    >
      <View style={styles.iconSlot} pointerEvents="none">
        <Icon
          name={isMobile ? "menu" : "sidebar-left"}
          bareTone={extraMutedIdleIcon ? "extraMuted" : undefined}
        />
        <MenuAttentionBadge summary={attention} />
      </View>
    </HeaderToggleButton>
  );
}

function menuAccessibilityLabel(input: {
  isOpen: boolean;
  attention: MenuAttentionSummary;
  openLabel: string;
  closeLabel: string;
  attentionLabel: string;
  runningLabel: string;
}): string {
  const parts = [input.isOpen ? input.closeLabel : input.openLabel];
  if (input.attention.count > 0) {
    parts.push(input.attentionLabel);
  }
  if (input.attention.running) {
    parts.push(input.runningLabel);
  }
  return parts.join(". ");
}

export type WideSidebarMenuToggleSlot = "hidden" | "placeholder" | "button";

/**
 * Single source of truth for what `SidebarMenuToggle` renders on wide layouts so callers budgeting
 * top-row width never drift from corner ownership, window-control obstruction, or overlay state.
 */
export function useWideSidebarMenuToggleSlot(): WideSidebarMenuToggleSlot {
  const ownsTopLeft = useOwnsWindowChromeCorner("top-left");
  const hasTopLeftWindowControls = useHasWindowChromeObstruction("top-left");
  const leftSidebarPresentation = useLeadingPresentation();
  const isOverlayOpen = useEffectiveOverlay() === "leading";

  if (!ownsTopLeft) {
    return "hidden";
  }
  // Without left window controls, the sidebar's own top bar owns the toggle while docked or open.
  if (!hasTopLeftWindowControls && leftSidebarPresentation === "dock") {
    return "hidden";
  }
  if (hasTopLeftWindowControls || (leftSidebarPresentation === "overlay" && isOverlayOpen)) {
    return "placeholder";
  }
  return "button";
}

export function SidebarMenuToggle({
  style,
  pill = false,
  pillTestID = "header-sidebar-pill",
  ...props
}: SidebarMenuToggleProps = {}) {
  const isMobile = useIsCompactFormFactor();
  const chromeScope = useIconButtonChromeScope();
  const wideSlot = useWideSidebarMenuToggleSlot();
  const inPill = chromeScope === "pill";
  const resolvedStyle = useMemo(
    () => [isMobile || inPill ? styles.leadingToggleCompact : styles.leadingToggleWide, style],
    [inPill, isMobile, style],
  );
  const placeholderStyle = useMemo(
    () => [headerIconSlotStyle.slot, resolvedStyle],
    [resolvedStyle],
  );

  if (!isMobile && wideSlot === "hidden") {
    return null;
  }

  if (!isMobile && wideSlot === "placeholder") {
    return (
      <View pointerEvents="none" style={placeholderStyle}>
        <View style={styles.desktopMenuIconSpace} />
      </View>
    );
  }

  const button = (
    <SidebarMenuToggleButton {...props} isMobile={isMobile} resolvedStyle={resolvedStyle} />
  );
  if (pill) {
    return (
      <ToolbarPill floating={false} testID={pillTestID}>
        {button}
      </ToolbarPill>
    );
  }
  return button;
}

export function WindowSidebarMenuToggle({ style, ...props }: SidebarMenuToggleProps = {}) {
  const chromeScope = useIconButtonChromeScope();
  const resolvedStyle = useMemo(
    () => [chromeScope === "pill" ? styles.leadingToggleCompact : styles.leadingToggleWide, style],
    [chromeScope, style],
  );
  return (
    <SidebarMenuToggleButton
      {...props}
      isMobile={false}
      extraMutedIdleIcon
      dataSet={WINDOW_NO_DRAG_DATASET}
      resolvedStyle={resolvedStyle}
    />
  );
}

const styles = StyleSheet.create((theme) => ({
  leadingToggleCompact: {
    marginLeft: 0,
  },
  leadingToggleWide: {
    marginLeft: -theme.spacing[2],
  },
  iconSlot: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "visible",
  },
  desktopMenuIconSpace: {
    width: theme.iconSize.md,
    height: theme.iconSize.md,
  },
}));
