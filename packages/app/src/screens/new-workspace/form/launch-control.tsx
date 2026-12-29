import { useCallback, useMemo, useState, type ReactElement } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useRouter } from "expo-router";
import Bot from "lucide-react-native/icons/bot";
import MessageCircle from "lucide-react-native/icons/message-circle";
import Sparkles from "lucide-react-native/icons/sparkles";
import SquareTerminal from "lucide-react-native/icons/square-terminal";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TerminalProfileIcon } from "@/components/terminal-profile-icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSessionStore } from "@/stores/session-store";
import { ICON_SIZE } from "@/styles/theme";
import {
  formatResolvedCommand,
  getTerminalProfileIcon,
  substitutePrompt,
} from "@getpaseo/protocol/terminal-profiles";
import type { TerminalProfile } from "@getpaseo/protocol/messages";
import { buildSettingsHostSectionRoute } from "@/utils/host-routes";
import type { Theme } from "@/styles/theme";
import {
  BLANK_TERMINAL_PROFILE_ID,
  CHAT_LAUNCH_TARGET,
  isBlankTerminalTarget,
  maestroLaunchTarget,
  OPENUI_CHAT_LAUNCH_TARGET,
  resolveLaunchPresentation,
  resolveLaunchProfile,
  terminalLaunchTarget,
  type LaunchPresentation,
  type LaunchTarget,
} from "@/new-workspace-launch/target";
import {
  FieldTriggerContent,
  useFieldTriggerStyle,
  type FieldTriggerVariant,
} from "./field-trigger";

const ThemedMessageCircle = withUnistyles(MessageCircle);
const ThemedBot = withUnistyles(Bot);
const ThemedSquareTerminal = withUnistyles(SquareTerminal);
const ThemedSparkles = withUnistyles(Sparkles);

const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const chatIcon = <ThemedMessageCircle size={ICON_SIZE.sm} uniProps={mutedColorMapping} />;
const agentIcon = <ThemedBot size={ICON_SIZE.sm} uniProps={mutedColorMapping} />;
const blankTerminalIcon = <ThemedSquareTerminal size={ICON_SIZE.sm} uniProps={mutedColorMapping} />;
const maestroIcon = <ThemedSparkles size={ICON_SIZE.sm} uniProps={mutedColorMapping} />;

const launchLabelKeys: Record<LaunchPresentation, string> = {
  chat: "newWorkspace.launch.chat",
  agent: "newWorkspace.launch.agent",
  maestro: "composer.maestroControl.title",
  terminal: "newWorkspace.launch.terminal",
};

const chatModeIcons: Record<Exclude<LaunchPresentation, "terminal">, ReactElement> = {
  chat: chatIcon,
  agent: agentIcon,
  maestro: maestroIcon,
};

/** Owns its own leading icon and select callback so neither is rebuilt per render of the menu. */
function LaunchProfileMenuItem({
  profile,
  selected,
  onSelect,
}: {
  profile: TerminalProfile;
  selected: boolean;
  onSelect: (profileId: string) => void;
}): ReactElement {
  const handleSelect = useCallback(() => onSelect(profile.id), [onSelect, profile.id]);
  const leading = useMemo(
    () => <TerminalProfileIcon iconKey={getTerminalProfileIcon(profile)} />,
    [profile],
  );
  // What the profile runs before any prompt is typed, so the row says what it
  // actually launches rather than making you open settings to find out. Nested
  // in the label rather than passed as `description` so it sits inline right
  // after the name and truncates with it on one line.
  const commandPreview = useMemo(
    () => formatResolvedCommand(substitutePrompt(profile, "")),
    [profile],
  );
  return (
    <DropdownMenuItem
      testID={`new-workspace-launch-option-${profile.id}`}
      onSelect={handleSelect}
      selected={selected}
      leading={leading}
    >
      {profile.name} <Text style={styles.command}>{commandPreview}</Text>
    </DropdownMenuItem>
  );
}

export interface LaunchControlProps {
  serverId: string;
  target: LaunchTarget;
  onChange: (target: LaunchTarget) => void;
  profiles: readonly TerminalProfile[];
  disabled?: boolean;
  variant: FieldTriggerVariant;
}

function TriggerIcon({
  presentation,
  profile,
}: {
  presentation: LaunchPresentation;
  profile: TerminalProfile | null;
}): ReactElement {
  if (presentation === "terminal") {
    return profile ? (
      <TerminalProfileIcon iconKey={getTerminalProfileIcon(profile)} />
    ) : (
      blankTerminalIcon
    );
  }
  return chatModeIcons[presentation];
}

/**
 * The form control choosing what New workspace submits to: the chat agent,
 * or a terminal. One trigger shaped like every other field trigger, opening
 * a menu whose Chat and Terminal groups are what keep a terminal profile named
 * "Codex" from reading as a chat Codex agent.
 */
export function LaunchControl({
  serverId,
  target,
  onChange,
  profiles,
  disabled = false,
  variant,
}: LaunchControlProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const supportsMaestro = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.maestro === true,
  );

  const selectedProfile = useMemo(() => resolveLaunchProfile(target, profiles), [target, profiles]);
  const presentation = useMemo(() => resolveLaunchPresentation(target), [target]);
  const triggerStyle = useFieldTriggerStyle(variant, disabled);
  const triggerIcon = useMemo(
    () => <TriggerIcon presentation={presentation} profile={selectedProfile} />,
    [presentation, selectedProfile],
  );

  // A profile's own name and logo say nothing about where it runs: a row
  // reading "(openai logo) Codex" is indistinguishable from a chat Codex agent.
  // Leading with the noun fixes that, and de-emphasising the profile name keeps
  // "Terminal" the thing you read first.
  const triggerLabel = t(launchLabelKeys[presentation]);

  const selectChat = useCallback(() => onChange(OPENUI_CHAT_LAUNCH_TARGET), [onChange]);
  const selectAgent = useCallback(() => onChange(CHAT_LAUNCH_TARGET), [onChange]);
  const selectMaestro = useCallback(() => onChange(maestroLaunchTarget("workspace")), [onChange]);
  const selectBlankTerminal = useCallback(
    () => onChange(terminalLaunchTarget(BLANK_TERMINAL_PROFILE_ID)),
    [onChange],
  );
  const selectTerminalProfile = useCallback(
    (profileId: string) => onChange(terminalLaunchTarget(profileId)),
    [onChange],
  );
  const openProfileSettings = useCallback(() => {
    router.push(buildSettingsHostSectionRoute(serverId, "terminals"));
  }, [router, serverId]);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen} compactMode="sheet">
      {/* MenuTrigger is not a forwardRef component and pins its own ref, so the
          tooltip anchors to a wrapping View instead. Suppressed while the menu
          is open so the two surfaces never overlap. */}
      <Tooltip delayDuration={300} enabledOnDesktop={!open && variant === "badge"}>
        <TooltipTrigger asChild>
          <View>
            <DropdownMenuTrigger
              testID="new-workspace-launch-trigger"
              disabled={disabled}
              style={triggerStyle}
              accessibilityRole="button"
              accessibilityLabel={t("newWorkspace.tooltips.launch")}
            >
              <FieldTriggerContent
                variant={variant}
                label={t("newWorkspace.launch.title")}
                icon={triggerIcon}
                value={triggerLabel}
                detail={selectedProfile?.name}
              />
            </DropdownMenuTrigger>
          </View>
        </TooltipTrigger>
        <TooltipContent side="top" align="center" offset={8}>
          <Text style={styles.tooltipText}>{t("newWorkspace.tooltips.launch")}</Text>
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="end"
        offset={8}
        width={260}
        sheetTitle={t("newWorkspace.launch.title")}
        testID="new-workspace-launch-menu"
      >
        {/* Chat is the OpenUI conversation; Agent is the original code-focused
            agent. Terminal keeps its group so a profile named Codex never reads
            as a chat Codex agent. */}
        <DropdownMenuItem
          testID="new-workspace-launch-option-chat"
          onSelect={selectChat}
          selected={presentation === "chat"}
          leading={chatIcon}
        >
          {t("newWorkspace.launch.chat")}
        </DropdownMenuItem>
        <DropdownMenuItem
          testID="new-workspace-launch-option-agent"
          onSelect={selectAgent}
          selected={presentation === "agent"}
          leading={agentIcon}
        >
          {t("newWorkspace.launch.agent")}
        </DropdownMenuItem>
        {supportsMaestro ? (
          <DropdownMenuItem
            testID="new-workspace-launch-option-maestro"
            onSelect={selectMaestro}
            selected={presentation === "maestro"}
            leading={maestroIcon}
          >
            {t("composer.maestroControl.title")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuLabel>{t("newWorkspace.launch.terminal")}</DropdownMenuLabel>
        <DropdownMenuItem
          testID="new-workspace-launch-option-blank"
          onSelect={selectBlankTerminal}
          selected={isBlankTerminalTarget(target)}
          leading={blankTerminalIcon}
        >
          {t("newWorkspace.launch.terminal")}
        </DropdownMenuItem>
        {profiles.map((profile) => (
          <LaunchProfileMenuItem
            key={profile.id}
            profile={profile}
            selected={selectedProfile?.id === profile.id}
            onSelect={selectTerminalProfile}
          />
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          testID="new-workspace-launch-manage-profiles"
          onSelect={openProfileSettings}
          muted
        >
          {t("newWorkspace.launch.manageProfiles")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const styles = StyleSheet.create((theme) => ({
  tooltipText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.popoverForeground,
  },
  command: {
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
}));
