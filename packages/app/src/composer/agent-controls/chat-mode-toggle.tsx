import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator } from "react-native";
import Bot from "lucide-react-native/icons/bot";
import MessageSquare from "lucide-react-native/icons/message-square";
import Sparkles from "lucide-react-native/icons/sparkles";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/contexts/toast-context";
import { useSessionStore } from "@/stores/session-store";
import type { AgentControlIcon, AgentControlIconProps } from "@/agent-controls/icons";
import {
  AgentControlTriggerFace,
  useAgentControlTriggerStyle,
} from "@/composer/agent-controls/control";
import { useComposerControlLayout } from "@/composer/agent-controls/layout-context";

const CHAT_MODE_SWITCH_TIMEOUT_MS = 30_000;

function PendingGlyph({ color }: AgentControlIconProps) {
  return <ActivityIndicator size="small" color={color} />;
}

/**
 * Composer control that switches the current chat between OpenUI Chat and Agent.
 * It uses the same trigger as the other composer pickers. The /mode command and
 * the tab menu do the same switch.
 */
export function ChatModeToggle({
  agentId,
  serverId,
  isOpenUIChat,
  isMaestro = false,
  surface = "toolbar",
}: {
  agentId: string;
  serverId: string;
  isOpenUIChat: boolean;
  isMaestro?: boolean;
  surface?: "toolbar" | "sheet";
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { presentation } = useComposerControlLayout();
  const client = useSessionStore((state) => state.sessions[serverId]?.client ?? null);
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const disabled = !client || pending;
  const triggerStyle = useAgentControlTriggerStyle({
    surface,
    showToolbarLabel: true,
    open,
    disabled,
  });

  const selectMode = useCallback(
    (mode: "chat" | "agent") => {
      if (!client || pending) return;
      const alreadyThere =
        !isMaestro && ((mode === "chat" && isOpenUIChat) || (mode === "agent" && !isOpenUIChat));
      if (alreadyThere) return;
      setPending(true);
      void client
        .setAgentChatMode(agentId, mode, { timeout: CHAT_MODE_SWITCH_TIMEOUT_MS })
        .catch((error: unknown) => {
          console.warn("[ChatModeToggle] Failed to switch mode", error);
          toast.error(t("composer.chatModeToggle.failed"));
        })
        .finally(() => setPending(false));
    },
    [agentId, client, isMaestro, isOpenUIChat, pending, t, toast],
  );
  const selectChat = useCallback(() => selectMode("chat"), [selectMode]);
  const selectAgent = useCallback(() => selectMode("agent"), [selectMode]);

  let label = t("composer.chatModeToggle.agent");
  if (isOpenUIChat) label = t("composer.chatModeToggle.chat");
  if (isMaestro) label = t("composer.maestroControl.title");
  let Icon: AgentControlIcon = Bot;
  if (isOpenUIChat) Icon = MessageSquare;
  if (isMaestro) Icon = Sparkles;
  if (pending) Icon = PendingGlyph;
  const accessibilityState = useMemo(() => ({ disabled, busy: pending }), [disabled, pending]);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen} compactMode="sheet">
      <DropdownMenuTrigger
        testID="composer-chat-mode-toggle"
        disabled={disabled}
        accessibilityLabel={t("composer.chatModeToggle.label")}
        accessibilityRole="button"
        accessibilityState={accessibilityState}
        style={triggerStyle}
      >
        <AgentControlTriggerFace
          icon={Icon}
          surface={surface}
          label={label}
          showToolbarLabel
          showSheetValue={false}
          inlineCaret={surface === "toolbar" && presentation.showCarets}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        offset={8}
        width={220}
        sheetTitle={t("composer.chatModeToggle.label")}
        testID="composer-chat-mode-menu"
      >
        <DropdownMenuItem
          testID="composer-chat-mode-chat"
          selected={isOpenUIChat}
          onSelect={selectChat}
        >
          {t("composer.chatModeToggle.chat")}
        </DropdownMenuItem>
        <DropdownMenuItem
          testID="composer-chat-mode-agent"
          selected={!isMaestro && !isOpenUIChat}
          onSelect={selectAgent}
        >
          {t("composer.chatModeToggle.agent")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
