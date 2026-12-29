import type { TFunction } from "i18next";
import { i18n } from "@/i18n/i18next";
import {
  formatPct,
  formatDisplayPct,
  formatProviderUsageLabel,
  formatShortAmount,
  formatUsageAccountName,
  formatUsageSourceLabel,
} from "./format";
import {
  displayPercent,
  resolveBalance,
  resolveBalanceAmount,
  resolveUsageSnapshot,
  usedPercent,
} from "./model";
import {
  effectiveUsagePins,
  sameUsagePin,
  UNIFIED_USAGE_PIN_ID,
  usageReportsOn,
  type UsagePin,
  type UsagePreferences,
} from "./preferences";
import { usageSourceTags } from "./source-tags";
import { windowTone } from "./tone";
import type { UsageBalance, UsageReportEntry, UsageTone, UsageWindow } from "./types";
import { resolveUnifiedUsage, type UnifiedUsage, type UnifiedWindow } from "./unified";

/** One summary window of one account, as the unified sidebar summary reads it. */
export interface PinnedUsageWindow extends UnifiedWindow {
  sourceId: string;
  sourceLabel: string;
  accountLabel: string | null;
  icon: string | null;
  windowLabel: string;
  /** Bare period token ("5h", "wk", "mo") used when full short labels overflow the sidebar row. */
  compactLabel: string;
}

/** One pinned window or balance of one account, as the sidebar Usage item shows it. */
export interface PinnedUsageValue {
  key: string;
  /** Accessible description, including the source, account, name and value. */
  label: string;
  /** What the line shows: a window's percent ("31%") or a balance's amount ("$14/$50"). */
  valueText: string;
  /** The short name ("5h"), empty for none, or the full label when the source sends none. */
  shortLabel: string;
  /** Bare period token ("5h", "wk", "mo") used when full short labels overflow the sidebar row. */
  compactLabel: string;
  /** A window's share, under the user's used/remaining preference. Balances have no meter. */
  meter: { percent: number; tone: UsageTone } | null;
}

/** One account's pinned values, under its source's icon: its windows, then its balances. */
export interface PinnedUsageSource {
  key: string;
  icon: string | null;
  /** Tells this account from its source's others; null when the source's icon is enough. */
  tag: string | null;
  /** The displayed values are retained from before a failed refresh. */
  hasError: boolean;
  values: PinnedUsageValue[];
  /** Summary windows, including every window when only the unified pin is on. */
  windows: PinnedUsageWindow[];
}

/**
 * What the sidebar Usage item shows: a placeholder until its host and first report list settle,
 * then the pinned values, or a plain Usage entry when none has data.
 */
export type UsageSidebarItemState =
  | { kind: "loading" }
  /** `complete` once the report list has loaded; before that, more sources may still arrive. */
  | { kind: "summary"; sources: readonly PinnedUsageSource[]; complete: boolean }
  | { kind: "entry" };

export function resolveUsageSidebarItem(input: {
  /** No host reports usage yet, and one is still connecting. */
  hostPending: boolean;
  /** The host's report list has loaded once, or there is nothing to load. */
  reportsSettled: boolean;
  sources: readonly PinnedUsageSource[];
}): UsageSidebarItemState {
  if (input.sources.length > 0) {
    return { kind: "summary", sources: input.sources, complete: input.reportsSettled };
  }
  if (input.hostPending || !input.reportsSettled) return { kind: "loading" };
  return { kind: "entry" };
}

/** Changes whenever the summary's text could take a different width. */
export function pinnedUsageMeasureKey(sources: readonly PinnedUsageSource[]): string {
  return sources
    .map((source) =>
      [
        source.key,
        source.tag ?? "",
        source.hasError ? "error" : "",
        ...source.values.map((value) =>
          [value.valueText, value.shortLabel, value.compactLabel].join(" "),
        ),
      ].join("\u0000"),
    )
    .join("\u0001");
}

/**
 * How much of each value the summary has room for. The first four are one line, richest first;
 * `wrapped` is the values alone on up to two lines, once even they do not fit on one.
 */
export type PinnedUsageLayout = "meters" | "labels" | "compact" | "values" | "wrapped";

// A meter narrower than this is a sliver that reads as noise rather than a share.
export const MIN_METER_WIDTH = 16;
/** The space between a meter and its text. */
export const METER_GAP = 4;

const DURATION_TOKEN_PATTERN = /^\d+[smhd]$/i;

function normalizePeriodToken(token: string): string | null {
  const lower = token.toLowerCase();
  if (lower === "wk" || lower === "weekly") return "wk";
  if (lower === "mo" || lower === "monthly") return "mo";
  if (DURATION_TOKEN_PATTERN.test(token)) return lower;
  return null;
}

/**
 * Extracts a bare period token ("5h", "wk", "mo") from a window's short label so tight sidebar
 * rows can keep shorthands visible instead of dropping every label when one window is scoped.
 */
function compactShortLabel(shortLabel: string): string {
  const trimmed = shortLabel.trim();
  if (trimmed === "") return "";
  const exact = normalizePeriodToken(trimmed);
  if (exact !== null) return exact;
  const parts = trimmed.split(/\s+/);
  if (parts.length > 1) {
    const first = normalizePeriodToken(parts[0]!);
    if (first !== null) return first;
    const last = normalizePeriodToken(parts[parts.length - 1]!);
    if (last !== null) return last;
  }
  return "";
}

/**
 * The richest layout that fits on one line: every window's meter, else its short label, else its
 * bare period shorthand, else the values alone. Meters are all or none; a line never mixes them.
 * Only when the values alone overflow does the summary wrap onto a second line.
 * Null until every width is measured: the line stays hidden rather than show a guess that changes
 * its content or height on the next frame.
 */
export function choosePinnedUsageLayout(input: {
  available: number | null;
  labelsWidth: number | null;
  compactWidth: number | null;
  valuesWidth: number | null;
  meterCount: number;
}): PinnedUsageLayout | null {
  const { available, labelsWidth, compactWidth, valuesWidth, meterCount } = input;
  if (available === null || labelsWidth === null || compactWidth === null || valuesWidth === null) {
    return null;
  }
  if (meterCount > 0 && labelsWidth + meterCount * (MIN_METER_WIDTH + METER_GAP) <= available) {
    return "meters";
  }
  if (labelsWidth <= available) return "labels";
  if (compactWidth <= available && compactWidth > valuesWidth) return "compact";
  if (valuesWidth <= available) return "values";
  return "wrapped";
}

function describe(entry: UsageReportEntry, windowLabel: string): string {
  return `${formatUsageAccountName(entry)} ${windowLabel}`;
}

function pinnedWindow(
  entry: UsageReportEntry,
  window: UsageWindow,
  preferences: UsagePreferences,
  t: TFunction,
): PinnedUsageValue | null {
  const percent = displayPercent(window, preferences.displayAs);
  if (percent === null) return null;
  const name = formatProviderUsageLabel(window.id, window.label, t);
  const shortLabel = window.shortLabel ?? name;
  return {
    key: `${entry.id}/${window.id}`,
    label: `${describe(entry, name)} ${formatDisplayPct(percent, preferences.displayAs, undefined, t)}`,
    valueText: formatPct(percent),
    shortLabel,
    compactLabel: compactShortLabel(shortLabel),
    meter: { percent, tone: windowTone(window) },
  };
}

function pinnedUsageWindow(
  entry: UsageReportEntry,
  window: UsageWindow,
  preferences: UsagePreferences,
  t: TFunction,
): PinnedUsageWindow | null {
  const percent = displayPercent(window, preferences.displayAs);
  if (percent === null) return null;
  const windowLabel = formatProviderUsageLabel(window.id, window.label, t);
  const shortLabel = window.shortLabel ?? windowLabel;
  return {
    key: `${entry.id}/${window.id}`,
    label: `${describe(entry, windowLabel)} ${formatDisplayPct(percent, preferences.displayAs, undefined, t)}`,
    shortLabel,
    compactLabel: compactShortLabel(shortLabel),
    percent,
    percentText: formatPct(percent),
    tone: windowTone(window),
    sourceId: entry.sourceId,
    sourceLabel: formatUsageSourceLabel(entry.sourceId, entry.sourceLabel, t),
    accountLabel: entry.account.label ?? null,
    icon: entry.icon ?? null,
    windowLabel,
    usedPercent: usedPercent(window) ?? 0,
    resetsAt: window.resetsAt ?? null,
    runsOutAt: window.runsOutAt ?? null,
    shortfallPct: window.shortfallPct ?? null,
  };
}

/**
 * What the sidebar shows of a balance, as its card row reads it but in a few characters. Null when
 * the balance has no amount to show, such as a limit with nothing used or left.
 */
function shortBalanceText(balance: UsageBalance): string | null {
  const amount = resolveBalanceAmount(balance);
  const format = (value: number) => formatShortAmount(value, balance.unit);
  switch (amount?.kind) {
    case "ofLimit":
      return amount.used != null ? `${format(amount.used)}/${format(amount.limit)}` : null;
    case "remaining":
      return format(amount.remaining);
    case "used":
      return format(amount.used);
    case undefined:
      return null;
  }
}

/** Whether pinning the balance shows anything in the sidebar, so its card row offers the pin. */
export function canPinBalance(balance: UsageBalance): boolean {
  return shortBalanceText(balance) !== null;
}

function pinnedBalance(
  entry: UsageReportEntry,
  balance: UsageBalance,
  t: TFunction,
): PinnedUsageValue | null {
  const valueText = shortBalanceText(balance);
  if (valueText === null) return null;
  const name = formatProviderUsageLabel(balance.id, balance.label, t);
  const shortLabel = balance.shortLabel ?? name;
  return {
    key: `${entry.id}/balance/${balance.id}`,
    label: `${describe(entry, name)} ${resolveBalance(balance, t).amountText}`,
    valueText,
    shortLabel,
    compactLabel: compactShortLabel(shortLabel),
    meter: null,
  };
}

function isWindowPin(pin: UsagePin): pin is Extract<UsagePin, { windowId: string }> {
  return "windowId" in pin;
}

/**
 * The sidebar Usage item's summary: one group per account in card order, each with its pinned
 * windows and then its pinned balances, in its report's order. Accounts turned off or with nothing
 * to show are left out. A source pinned only through its unified summary keeps every window.
 */
export function resolvePinnedUsage(
  reports: readonly UsageReportEntry[],
  preferences: UsagePreferences,
  t: TFunction = i18n.t,
): PinnedUsageSource[] {
  const pins = effectiveUsagePins(preferences, reports);
  const shown = usageReportsOn(reports, preferences).flatMap((entry) => {
    const snapshot = resolveUsageSnapshot(entry);
    if (!snapshot) return [];
    const { sourceId } = entry;
    const sourcePins = pins.filter((pin) => pin.sourceId === sourceId);
    const pinnedWindowIds = new Set(
      sourcePins
        .filter(isWindowPin)
        .map((pin) => pin.windowId)
        .filter((id) => id !== UNIFIED_USAGE_PIN_ID),
    );
    const keepAllWindows =
      pinnedWindowIds.size === 0 &&
      sourcePins.some((pin) => isWindowPin(pin) && pin.windowId === UNIFIED_USAGE_PIN_ID);
    const pinned = (pin: UsagePin) => pins.some((existing) => sameUsagePin(existing, pin));
    const windows = snapshot.report.windows
      .filter((window) => keepAllWindows || pinned({ sourceId, windowId: window.id }))
      .map((window) => pinnedWindow(entry, window, preferences, t));
    const summaryWindows = snapshot.report.windows
      .filter((window) => keepAllWindows || pinned({ sourceId, windowId: window.id }))
      .map((window) => pinnedUsageWindow(entry, window, preferences, t))
      .filter((window) => window !== null);
    const balances = (snapshot.report.balances ?? [])
      .filter((balance) => pinned({ sourceId, balanceId: balance.id }))
      .map((balance) => pinnedBalance(entry, balance, t));
    const values = [...windows, ...balances].filter((value) => value !== null);
    if (values.length === 0) return [];
    return [{ entry, values, windows: summaryWindows }];
  });
  // Only the accounts the sidebar draws can be mistaken for each other.
  const tags = usageSourceTags(shown.map((source) => source.entry));
  return shown.map(({ entry, values, windows }) => ({
    key: entry.id,
    icon: entry.icon ?? null,
    tag: tags.get(entry.id) ?? null,
    hasError: entry.report.status === "error",
    values,
    windows,
  }));
}

/** One entry in the sidebar Usage line: a pinned window or a provider's unified summary. */
export type PinnedUsageItem =
  | {
      kind: "unified";
      key: string;
      sourceKey: string;
      source: PinnedUsageSource;
      unified: UnifiedUsage<PinnedUsageWindow>;
    }
  | { kind: "window"; key: string; sourceKey: string; window: PinnedUsageWindow };

/**
 * The sidebar Usage line, in source/report order: the unified summary when its pin is on,
 * then each pinned window. A window pin no longer pulls in the provider's other windows.
 */
export function resolvePinnedUsageItems(
  reports: readonly UsageReportEntry[],
  preferences: UsagePreferences,
  t: TFunction = i18n.t,
): PinnedUsageItem[] {
  const pins = effectiveUsagePins(preferences, reports);
  return usageReportsOn(reports, preferences).flatMap((entry) => {
    const snapshot = resolveUsageSnapshot(entry);
    if (!snapshot) return [];
    const sourcePins = pins.filter((pin) => pin.sourceId === entry.sourceId);
    if (sourcePins.length === 0) return [];

    const allWindows = snapshot.report.windows
      .map((window) => pinnedUsageWindow(entry, window, preferences, t))
      .filter((window) => window !== null);
    const source: PinnedUsageSource = {
      key: entry.id,
      icon: entry.icon ?? null,
      tag: null,
      hasError: entry.report.status === "error",
      values: allWindows.map((window) => ({
        key: window.key,
        label: window.label,
        valueText: window.percentText,
        shortLabel: window.shortLabel,
        compactLabel: window.compactLabel,
        meter: { percent: window.percent, tone: window.tone },
      })),
      windows: allWindows,
    };
    const items: PinnedUsageItem[] = [];

    if (
      allWindows.length > 0 &&
      sourcePins.some((pin) => isWindowPin(pin) && pin.windowId === UNIFIED_USAGE_PIN_ID)
    ) {
      const unified = resolveUnifiedUsage([source], { displayAs: preferences.displayAs });
      if (unified) {
        items.push({
          kind: "unified",
          key: `${entry.id}/${UNIFIED_USAGE_PIN_ID}`,
          sourceKey: entry.id,
          source,
          unified,
        });
      }
    }

    const pinnedWindowIds = new Set(
      sourcePins
        .filter(isWindowPin)
        .map((pin) => pin.windowId)
        .filter((id) => id !== UNIFIED_USAGE_PIN_ID),
    );
    for (const raw of snapshot.report.windows) {
      if (!pinnedWindowIds.has(raw.id)) continue;
      const window = pinnedUsageWindow(entry, raw, preferences, t);
      if (!window) continue;
      items.push({
        kind: "window",
        key: `${entry.id}/${raw.id}`,
        sourceKey: entry.id,
        window,
      });
    }

    return items;
  });
}

function pinnedSidebarItemValue(
  item: PinnedUsageItem,
  preferences: UsagePreferences,
  t: TFunction,
): PinnedUsageValue {
  if (item.kind === "window") {
    return {
      key: item.window.key,
      label: item.window.label,
      valueText: item.window.percentText,
      shortLabel: item.window.shortLabel,
      compactLabel: item.window.compactLabel,
      meter: { percent: item.window.percent, tone: item.window.tone },
    };
  }
  const shortLabel = t("providerUsage.unified.short");
  return {
    key: item.key,
    label: `${item.unified.driver.sourceLabel} ${shortLabel} ${formatDisplayPct(item.unified.percent, preferences.displayAs, undefined, t)}`,
    valueText: item.unified.percentText,
    shortLabel,
    compactLabel: shortLabel,
    meter: { percent: item.unified.percent, tone: item.unified.tone },
  };
}

/**
 * The sidebar Usage line: the unified summary when its pin is on, then each pinned window,
 * then pinned balances. Upstream's summary still lists every window for a unified-only pin;
 * the sidebar keeps the fork's one Overall meter.
 */
export function resolveSidebarUsageSources(
  reports: readonly UsageReportEntry[],
  preferences: UsagePreferences,
  t: TFunction = i18n.t,
): PinnedUsageSource[] {
  const sources = resolvePinnedUsage(reports, preferences, t);
  const items = resolvePinnedUsageItems(reports, preferences, t);
  return sources.flatMap((source) => {
    const itemValues = items
      .filter((item) => item.sourceKey === source.key)
      .map((item) => pinnedSidebarItemValue(item, preferences, t));
    const balances = source.values.filter((value) => value.meter === null);
    const values = [...itemValues, ...balances];
    if (values.length === 0) return [];
    return [{ ...source, values }];
  });
}
