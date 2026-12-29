import type { TFunction } from "i18next";
import { useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { isWeb } from "@/constants/platform";
import { formatUsageDetailLabel, formatUsagePlanLabel } from "./format";
import { resolveUsageReport } from "./model";
import type { PinnedUsageItem, PinnedUsageLayout } from "./pinned";
import { UsageSourceIcon } from "./source-icon";
import type { UsageDisplayAs } from "./preferences";
import type { UsageReportEntry, UsageWindow } from "./types";
import { resolveReportUnifiedUsage } from "./unified";
import { UnifiedUsageSummary } from "./unified-summary";
import { UsageBalanceBar } from "./balance-bar";
import { UsageWindowBar } from "./window-bar";

const ignorePin = () => {};
const SOURCE_ICON_SIZE = 14;

/**
 * One pinned sidebar meter. Hovering it, and only it, opens the consumption readout the Usage
 * tab shows for that pin. A press still belongs to the row around these meters.
 */
export function PinnedUsageHover({
  item,
  entry,
  displayAs,
  layout,
  slotStyle,
  children,
}: {
  item: PinnedUsageItem;
  entry: UsageReportEntry | null;
  displayAs: UsageDisplayAs;
  layout: PinnedUsageLayout;
  slotStyle: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState(false);
  const showHover = useCallback(() => setHovered(true), []);
  const hideHover = useCallback(() => setHovered(false), []);
  const label = hoverLabel(item, t);
  const shareWidth = layout === "meters";
  const slot = shareWidth ? [slotStyle, styles.slot, styles.slotShare] : [slotStyle, styles.slot];
  const hit = shareWidth ? [styles.hit, styles.hitShare] : styles.hit;
  if (!isWeb) return <View style={slot}>{children}</View>;
  return (
    <HoverCard>
      <HoverCardTrigger style={slot} accessibilityLabel={label}>
        <View
          style={hovered ? [hit, styles.hitHovered] : hit}
          onPointerEnter={showHover}
          onPointerLeave={hideHover}
          testID="sidebar-usage-item"
        >
          {children}
        </View>
      </HoverCardTrigger>
      <HoverCardContent
        placement="top"
        offset={8}
        accessibilityLabel={label}
        testID="sidebar-usage-popover"
        style={styles.card}
      >
        <PinnedUsagePopoverBody item={item} entry={entry} displayAs={displayAs} />
      </HoverCardContent>
    </HoverCard>
  );
}

/** The Usage tab's consumption for one pin: the whole account for Overall, one window otherwise. */
export function PinnedUsagePopoverBody({
  item,
  entry,
  displayAs,
}: {
  item: PinnedUsageItem;
  entry: UsageReportEntry | null;
  displayAs: UsageDisplayAs;
}) {
  const { t } = useTranslation();
  const resolved = entry ? resolveUsageReport(entry, t) : null;
  const source = sourceIdentity(item);
  const unified =
    item.kind === "unified" && resolved && resolved.windows.length > 1
      ? resolveReportUnifiedUsage({ windows: resolved.windows, displayAs, t })
      : null;
  const windows = windowsForPin(item, entry, resolved?.windows ?? []);
  return (
    <View>
      <View style={styles.header}>
        <UsageSourceIcon svg={source.icon} size={SOURCE_ICON_SIZE} />
        <Text style={styles.name} numberOfLines={1}>
          {source.label}
        </Text>
        {resolved?.planLabel ? (
          <StatusBadge
            label={formatUsagePlanLabel(resolved.planLabel, t)}
            variant="muted"
            size="xs"
          />
        ) : null}
      </View>
      {unified ? (
        <UnifiedUsageSummary
          unified={unified}
          displayAs={displayAs}
          retained={resolved?.retained ?? false}
          dense
          shortReset
        />
      ) : null}
      <View style={styles.bars}>
        {windows.map((window) => (
          <UsageWindowBar
            key={window.id}
            window={window}
            retained={resolved?.retained ?? false}
            displayAs={displayAs}
            forecastAt={resolved?.forecastAt ?? null}
            pinnable={false}
            pinned={false}
            onTogglePin={ignorePin}
            pinLabel=""
            pinTestID=""
            shortReset
          />
        ))}
        {item.kind === "unified"
          ? (resolved?.balances ?? []).map((balance) => (
              <UsageBalanceBar
                key={balance.id}
                balance={balance}
                retained={resolved?.retained ?? false}
                pinnable={false}
                pinned={false}
                onTogglePin={ignorePin}
                pinLabel=""
                pinTestID=""
                shortReset
              />
            ))
          : null}
      </View>
      {item.kind === "unified" && resolved && resolved.details.length > 0 ? (
        <View style={styles.details}>
          {resolved.details.map((detail) => (
            <View key={detail.id} style={styles.detailRow}>
              <Text style={styles.detailLabel} numberOfLines={1}>
                {formatUsageDetailLabel(detail.id, detail.label, t)}
              </Text>
              <Text style={styles.detailValue} numberOfLines={1}>
                {detail.value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function hoverLabel(item: PinnedUsageItem, t: TFunction): string {
  if (item.kind === "unified") {
    return `${item.unified.driver.sourceLabel} ${t("providerUsage.unified.title")}`;
  }
  return item.window.label;
}

function sourceIdentity(item: PinnedUsageItem): {
  label: string;
  icon: string | null;
} {
  if (item.kind === "unified") {
    return {
      label: item.unified.driver.sourceLabel,
      icon: item.source.icon,
    };
  }
  return {
    label: item.window.sourceLabel,
    icon: item.window.icon,
  };
}

function windowsForPin(
  item: PinnedUsageItem,
  entry: UsageReportEntry | null,
  windows: readonly UsageWindow[],
): UsageWindow[] {
  if (item.kind === "unified") return [...windows];
  if (!entry) return [];
  return windows.filter((window) => `${entry.id}/${window.id}` === item.window.key);
}

const styles = StyleSheet.create((theme) => ({
  slot: {
    alignSelf: "stretch",
  },
  // Meters share the leftover width equally. Labels and percents keep their
  // natural width so "Overall" is not clipped when several pins sit on one line.
  slotShare: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
  },
  hit: {
    alignSelf: "stretch",
    flexDirection: "row",
    alignItems: "center",
    borderRadius: theme.borderRadius.md,
  },
  hitShare: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  hitHovered: {
    backgroundColor: theme.colors.surfaceSidebarHover,
  },
  card: {
    width: 300,
    paddingVertical: theme.spacing[3],
    paddingHorizontal: theme.spacing[3],
    gap: theme.spacing[4],
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  name: {
    flexShrink: 1,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  bars: {
    gap: theme.spacing[1],
  },
  details: {
    gap: theme.spacing[1],
  },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: theme.spacing[2],
  },
  detailLabel: {
    flexShrink: 1,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  detailValue: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
  },
}));
