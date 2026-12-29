import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Keyboard,
  Pressable,
  Text,
  View,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { AgentProvider } from "@getpaseo/protocol/agent-types";
import type { AgentProfile, AgentProfilePicker, AgentProfileSeed } from "@/agent-profiles";
import { ComboboxTrigger } from "@/components/ui/combobox-trigger";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { Combobox, type ComboboxOption, type ComboboxProps } from "@/components/ui/combobox";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { ModelBrowser, ModelProviderGlyph, useModelBrowser } from "@/components/model-browser";
import { resolveModelBrowserScrolling } from "@/components/model-browser-view";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isNative, isWeb } from "@/constants/platform";
import { ModelIconGlyph } from "@/model-icons/glyph";
import type { ModelIconId } from "@/model-icons/icons";
import { resolveChoiceIconId, shouldHideRedundantModelGlyph } from "@/model-icons/resolve";
import type { ProviderSelectorProvider } from "@/provider-selection/provider-selection";
import { useActiveRouter } from "@/model-routers/use-router-picker";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import {
  TOOLBAR_GLYPH_SIZES,
  toolbarContentSlot,
  type ToolbarGlyph,
} from "@/components/ui/control-geometry";

import {
  KeyboardToggleClose,
  useKeyboardToggle,
  type KeyboardToggleAction,
} from "@/hooks/use-keyboard-toggle";

const EMPTY_COMBOBOX_OPTIONS: ComboboxOption[] = [];
const DEFAULT_TRIGGER_DECORATION = { showCaret: true, tooltip: undefined };
const SHEET_SNAP_POINTS = ["80%", "90%"];
const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);

const foregroundMutedMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});

function noop() {}

interface CombinedModelSelectorProps {
  providers: ProviderSelectorProvider[];
  selectedProvider: string;
  selectedModel: string;
  onSelect: (provider: AgentProvider, modelId: string, serverId?: string | null) => void;
  isLoading: boolean;
  profiles?: AgentProfilePicker | null;
  onApplyProfile?: (profileId: string) => void;
  onEditProfiles?: () => void;
  onCreateProfile?: (seed: AgentProfileSeed) => Promise<AgentProfile | null> | void;
  onEditProfile?: (profileId: string) => void;
  renderTrigger?: (input: {
    selectedModelLabel: string;
    onPress: () => void;
    disabled: boolean;
    isOpen: boolean;
    hovered: boolean;
    pressed: boolean;
  }) => React.ReactNode;
  toggleAction?: KeyboardToggleAction;
  onOpen?: () => void;
  onClose?: () => void;
  onRetryProvider?: (provider: AgentProvider) => void;
  isRetryingProvider?: boolean;
  disabled?: boolean;
  serverId?: string | null;
  desktopPlacement?: ComboboxProps["desktopPlacement"];
  desktopMinWidth?: number;
  /**
   * Render the custom trigger as a full-width form field: the outer Pressable
   * becomes a transparent passthrough that stretches its child edge-to-edge and
   * stops painting its own hover/pressed background and rounded corners. The
   * trigger itself owns the field visuals and reads hovered/pressed to show its
   * active state. Without this the trigger stays a content-width toolbar chip
   * (the composer's layout).
   */
  triggerFill?: boolean;
  toolbar?: {
    /** Upstream toolbar geometry. Optional so our numeric `glyphSize` callers still work. */
    glyph?: ToolbarGlyph;
    glyphSize?: number;
    showCaret: boolean;
    tooltip?: ReactNode;
  };
  /** Called after the user picks (or clears) a router in the browser. */
  onRouterPicked?: (routerId: string | null) => void;
  /** Replaces the default "selected model" label when this selector is not the chat's model. */
  accessibilityLabel?: string;
  /** Short explanation shown above the trigger. */
  tooltip?: string;
  /** Router bound to the chat (or staged); undefined uses the default router. */
  activeRouterId?: string | null;
  /** Bumps when something outside the toolbar should open the browser (e.g. stream error card). */
  openRequestNonce?: number;
}

/**
 * The closed list hides its hint. Focus inside the open search is not the trigger,
 * and the hint would cover the rows.
 */
function withModelSelectorTooltip(
  trigger: ReactElement,
  tooltip: ReactNode | undefined,
  isOpen: boolean,
): ReactElement {
  if (!tooltip || isOpen) return trigger;
  return (
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger asChild triggerRefProp="ref">
        {trigger}
      </TooltipTrigger>
      <TooltipContent side="top" align="center" offset={8}>
        {typeof tooltip === "string" ? <Text style={styles.tooltipText}>{tooltip}</Text> : tooltip}
      </TooltipContent>
    </Tooltip>
  );
}

function DefaultModelSelectorTrigger({
  anchorRef,
  disabled,
  onPress,
  style,
  accessibilityLabel,
  toolbar,
  selectedProvider,
  serverId,
  label,
  activeRouterName,
  iconId,
}: {
  anchorRef: RefObject<View | null>;
  disabled: boolean;
  onPress: () => void;
  style: (state: { pressed: boolean; hovered: boolean; focused: boolean }) => StyleProp<ViewStyle>;
  accessibilityLabel: string;
  toolbar?: { glyph?: ToolbarGlyph; glyphSize?: number; showCaret?: boolean };
  selectedProvider: string;
  serverId: string | null;
  label: string;
  activeRouterName: string | null;
  iconId: ModelIconId | null;
}): ReactElement {
  const glyphSize = toolbar?.glyphSize ?? toolbar?.glyph?.size ?? ICON_SIZE.md;
  const hasProvider = selectedProvider.trim().length > 0;
  const showModelGlyph =
    iconId !== null && !shouldHideRedundantModelGlyph(selectedProvider, iconId);
  const showGlyph = showModelGlyph || hasProvider;
  const glyphBoxStyle = glyphSize === 20 ? styles.toolbarGlyph20 : styles.toolbarGlyph16;
  return (
    <ComboboxTrigger
      ref={anchorRef}
      collapsable={false}
      disabled={disabled}
      onPress={onPress}
      style={style}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      testID="combined-model-selector"
      chevron={toolbar?.showCaret === false ? null : undefined}
    >
      {showGlyph ? (
        <View style={styles.toolbarGlyphRow}>
          {hasProvider ? (
            <View style={glyphBoxStyle}>
              <ModelProviderGlyph
                provider={selectedProvider}
                serverId={serverId}
                size={glyphSize}
                strokeWidth={toolbar?.glyph?.strokeWidth}
                tone={toolbar?.glyph?.tone}
              />
            </View>
          ) : null}
          {showModelGlyph && iconId ? (
            <View style={glyphBoxStyle}>
              <ModelIconGlyph id={iconId} size={glyphSize} color={styles.mark.color} />
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={styles.triggerTextColumn}>
        <Text style={styles.triggerText} numberOfLines={1} ellipsizeMode="tail">
          {label}
        </Text>
        {activeRouterName ? (
          <Text style={styles.triggerRouter} numberOfLines={1} ellipsizeMode="tail">
            {activeRouterName}
          </Text>
        ) : null}
      </View>
    </ComboboxTrigger>
  );
}

export function CombinedModelSelector(props: CombinedModelSelectorProps) {
  const isCompact = useIsCompactFormFactor();
  // One frame per form factor: a sheet that drills into providers, or a two-pane popover.
  return isCompact ? (
    <CompactCombinedModelSelector {...props} />
  ) : (
    <DesktopCombinedModelSelector {...props} />
  );
}

function useCombinedModelSelectorController({
  providers,
  selectedProvider,
  selectedModel,
  onSelect,
  isLoading,
  profiles = null,
  onApplyProfile,
  onEditProfiles,
  onCreateProfile,
  onEditProfile,
  toggleAction,
  onOpen,
  onClose,
  onRetryProvider,
  isRetryingProvider = false,
  disabled = false,
  serverId = null,
  onRouterPicked,
  activeRouterId,
  openRequestNonce = 0,
}: CombinedModelSelectorProps) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const activeRouter = useActiveRouter(serverId, activeRouterId);
  const activeRouterName = activeRouter?.name ?? t("modelSelector.defaultModel");
  const modelBrowserScrolling = resolveModelBrowserScrolling({ isNative, isCompact });
  const anchorRef = useRef<View>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isContentReady, setIsContentReady] = useState(isWeb);
  const browser = useModelBrowser({
    providers,
    selectedProvider,
    selectedModel,
    isLoading,
    profiles,
    serverId,
  });
  const { prepareToOpen, reset } = browser;

  const handleOpenChange = useCallback(
    (open: boolean) => {
      setIsOpen(open);
      if (open) {
        prepareToOpen();
        onOpen?.();
        return;
      }
      reset();
      if (isCompact) Keyboard.dismiss();
      onClose?.();
    },
    [isCompact, onClose, onOpen, prepareToOpen, reset],
  );

  const handleSelect = useCallback(
    (provider: string, modelId: string, targetServerId?: string | null) => {
      onSelect(provider, modelId, targetServerId);
      handleOpenChange(false);
    },
    [handleOpenChange, onSelect],
  );

  useEffect(() => {
    if (isWeb) return () => {};
    if (!isOpen) {
      setIsContentReady(false);
      return () => {};
    }
    const frame = requestAnimationFrame(() => {
      setIsContentReady(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  const handleTriggerPress = useCallback(() => {
    handleOpenChange(!isOpen);
  }, [handleOpenChange, isOpen]);

  // Only an actual nonce change should open the picker. `handleOpenChange`
  // changes whenever the selected model/provider changes (it closes over
  // `prepareToOpen`), so depending on it here reopens the picker on every
  // selection and leaves it stuck open.
  const lastOpenRequestNonceRef = useRef(openRequestNonce);
  useEffect(() => {
    if (openRequestNonce < 1) return;
    if (lastOpenRequestNonceRef.current === openRequestNonce) return;
    lastOpenRequestNonceRef.current = openRequestNonce;
    handleOpenChange(true);
  }, [handleOpenChange, openRequestNonce]);

  useKeyboardToggle({
    action: toggleAction,
    disabled,
    open: isOpen,
    searchFocused: browser.isSearchFocused,
    onToggle: handleTriggerPress,
  });

  const handleApplyProfile = useCallback(
    (profileId: string) => {
      onApplyProfile?.(profileId);
      handleOpenChange(false);
    },
    [handleOpenChange, onApplyProfile],
  );

  const handleEditProfiles = useCallback(() => {
    handleOpenChange(false);
    onEditProfiles?.();
  }, [handleOpenChange, onEditProfiles]);

  const handleCreateProfile = useCallback(
    (seed: AgentProfileSeed) => {
      if (seed.modelId) {
        onSelect(seed.provider, seed.modelId);
      }
      handleOpenChange(false);
      void onCreateProfile?.(seed);
    },
    [handleOpenChange, onCreateProfile, onSelect],
  );

  const handleEditProfile = useCallback(
    (profileId: string) => {
      handleOpenChange(false);
      onEditProfile?.(profileId);
    },
    [handleOpenChange, onEditProfile],
  );

  const selectorBody = isContentReady ? (
    <ModelBrowser
      state={browser}
      onSelect={handleSelect}
      onApplyProfile={handleApplyProfile}
      onEditProfiles={onEditProfiles ? handleEditProfiles : undefined}
      onCreateProfile={onCreateProfile ? handleCreateProfile : undefined}
      onEditProfile={onEditProfile ? handleEditProfile : undefined}
      onRetryProvider={onRetryProvider}
      isRetryingProvider={isRetryingProvider}
      scrolling={modelBrowserScrolling}
      onRouterPicked={onRouterPicked}
      selectedRouterId={activeRouterId}
    />
  ) : (
    <View style={styles.sheetLoadingState}>
      <ThemedLoadingSpinner size={ICON_SIZE.sm} uniProps={foregroundMutedMapping} />
      <Text style={styles.sheetLoadingText}>{t("modelSelector.loadingSelector")}</Text>
    </View>
  );

  return {
    t,
    activeRouter,
    activeRouterName,
    anchorRef,
    isOpen,
    browser,
    handleOpenChange,
    handleTriggerPress,
    selectorBody,
  };
}

function ModelSelectorTriggerView({
  props,
  controller,
}: {
  props: CombinedModelSelectorProps;
  controller: ReturnType<typeof useCombinedModelSelectorController>;
}) {
  const {
    selectedProvider,
    selectedModel,
    renderTrigger,
    disabled = false,
    serverId = null,
    triggerFill = false,
    toolbar,
    accessibilityLabel: accessibilityLabelProp,
    tooltip,
  } = props;
  const { t, activeRouter, activeRouterName, anchorRef, isOpen, browser, handleTriggerPress } =
    controller;

  const triggerStyle = useCallback(
    ({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) => {
      if (triggerFill) {
        return [
          styles.trigger,
          styles.customTriggerWrapper,
          styles.triggerFill,
          disabled && styles.triggerDisabled,
        ];
      }
      return [
        styles.trigger,
        Boolean(hovered) && styles.triggerHovered,
        (pressed || isOpen) && styles.triggerPressed,
        disabled && styles.triggerDisabled,
        renderTrigger ? styles.customTriggerWrapper : null,
      ];
    },
    [disabled, isOpen, renderTrigger, triggerFill],
  );

  const accessibilityLabel =
    accessibilityLabelProp ??
    t("modelSelector.selectedModel", {
      model: browser.selectedModelLabel,
    });
  const { tooltip: toolbarTooltip } = toolbar ?? DEFAULT_TRIGGER_DECORATION;
  const trigger = renderTrigger ? (
    <Pressable
      ref={anchorRef}
      collapsable={false}
      disabled={disabled}
      onPress={handleTriggerPress}
      style={triggerStyle}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      testID="combined-model-selector"
    >
      {({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) =>
        renderTrigger({
          selectedModelLabel: browser.triggerLabel,
          onPress: handleTriggerPress,
          disabled,
          isOpen,
          hovered: Boolean(hovered),
          pressed,
        })
      }
    </Pressable>
  ) : (
    <DefaultModelSelectorTrigger
      anchorRef={anchorRef}
      disabled={disabled}
      onPress={handleTriggerPress}
      style={triggerStyle}
      accessibilityLabel={accessibilityLabel}
      {...(toolbar === undefined ? {} : { toolbar })}
      selectedProvider={selectedProvider}
      serverId={serverId}
      label={browser.triggerLabel}
      activeRouterName={activeRouterName}
      iconId={resolveChoiceIconId({
        modelId: selectedModel,
        modelLabel: browser.selectedModelLabel,
        router: activeRouter,
      })}
    />
  );
  return withModelSelectorTooltip(trigger, toolbarTooltip ?? tooltip, isOpen);
}

function DesktopCombinedModelSelector(props: CombinedModelSelectorProps) {
  const controller = useCombinedModelSelectorController(props);
  const { desktopPlacement, desktopMinWidth, toggleAction } = props;
  const { anchorRef, isOpen, browser, handleOpenChange, selectorBody } = controller;
  const handleClose = useCallback(() => handleOpenChange(false), [handleOpenChange]);

  return (
    <>
      <ModelSelectorTriggerView props={props} controller={controller} />
      <Combobox
        options={EMPTY_COMBOBOX_OPTIONS}
        value=""
        onSelect={noop}
        open={isOpen}
        onOpenChange={handleOpenChange}
        anchorRef={anchorRef}
        desktopPlacement={desktopPlacement}
        desktopMinWidth={desktopMinWidth}
        desktopLockWidth
        desktopFixedHeight={browser.desktopFixedHeight}
        desktopChildrenScrollEnabled={false}
        header={browser.header}
        keyboard={browser.keyboard}
        mobileChildrenScrollEnabled={!browser.isDrillDownView || !isNative}
        mobileChildrenContentContainerStyle={styles.mobileBrowserContent}
      >
        <KeyboardToggleClose actionId={toggleAction?.id} onClose={handleClose} />
        {selectorBody}
      </Combobox>
    </>
  );
}

function CompactCombinedModelSelector(props: CombinedModelSelectorProps) {
  const controller = useCombinedModelSelectorController(props);
  const { toggleAction } = props;
  const { t, isOpen, browser, handleOpenChange, selectorBody } = controller;
  const handleClose = useCallback(() => handleOpenChange(false), [handleOpenChange]);
  const header = useMemo<SheetHeader>(
    () => browser.header ?? { title: t("modelSelector.selectModel") },
    [browser.header, t],
  );

  return (
    <>
      <ModelSelectorTriggerView props={props} controller={controller} />
      <AdaptiveModalSheet
        header={header}
        visible={isOpen}
        onClose={handleClose}
        snapPoints={SHEET_SNAP_POINTS}
        desktopHeight="80%"
        scrollable={false}
        keyboard={browser.keyboard}
        contentStyle={styles.sheetBody}
        testID="model-selector-sheet"
      >
        <KeyboardToggleClose actionId={toggleAction?.id} onClose={handleClose} />
        {selectorBody}
      </AdaptiveModalSheet>
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  sheetBody: {
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
    gap: 0,
  },
  mobileBrowserContent: {
    paddingHorizontal: 0,
  },
  trigger: {
    minHeight: 28,
    minWidth: 0,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "transparent",
    gap: theme.spacing[1],
    ...toolbarContentSlot(),
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: theme.borderRadius["2xl"],
  },
  triggerHovered: {
    backgroundColor: theme.colors.surface2,
  },
  mark: {
    color: theme.colors.foregroundMuted,
  },
  toolbarGlyphRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    flexShrink: 0,
  },
  toolbarGlyph16: {
    width: 16,
    height: 16,
    flexShrink: 0,
  },
  toolbarGlyph20: {
    width: 20,
    height: 20,
    flexShrink: 0,
  },
  glyph: {
    width: ICON_SIZE.md,
    height: ICON_SIZE.md,
    flexShrink: 0,
  },
  toolbarGlyph: {
    width: TOOLBAR_GLYPH_SIZES.label,
    height: TOOLBAR_GLYPH_SIZES.label,
    flexShrink: 0,
  },
  triggerPressed: {
    backgroundColor: theme.colors.surface2,
  },
  triggerDisabled: {
    opacity: 0.5,
  },
  triggerText: {
    minWidth: 0,
    flexShrink: 1,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
  },
  triggerTextColumn: {
    minWidth: 0,
    flexShrink: 1,
  },
  triggerRouter: {
    minWidth: 0,
    flexShrink: 1,
    color: theme.colors.foregroundExtraMuted,
    fontSize: theme.fontSize["2xs"],
    fontWeight: theme.fontWeight.normal,
  },
  // A custom trigger, such as a form field, owns its own box: none of the toolbar slot applies.
  customTriggerWrapper: {
    paddingHorizontal: 0,
    paddingVertical: 0,
    height: "auto",
  },
  triggerFill: {
    alignSelf: "stretch",
    flexShrink: 0,
    flexDirection: "column",
    alignItems: "stretch",
    backgroundColor: "transparent",
    borderRadius: 0,
  },
  sheetLoadingState: {
    minHeight: 160,
    justifyContent: "center",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  sheetLoadingText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  tooltipText: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    lineHeight: theme.fontSize.base * 1.4,
  },
}));
