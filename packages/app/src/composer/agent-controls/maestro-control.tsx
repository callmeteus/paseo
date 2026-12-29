import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator } from "react-native";
import Sparkles from "lucide-react-native/icons/sparkles";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/contexts/toast-context";
import { useSessionStore } from "@/stores/session-store";
import type { AgentControlIconProps } from "@/agent-controls/icons";
import {
  AgentControlTriggerFace,
  useAgentControlTriggerStyle,
} from "@/composer/agent-controls/control";
import { useComposerControlLayout } from "@/composer/agent-controls/layout-context";

function PendingGlyph({ color }: AgentControlIconProps) {
  return <ActivityIndicator size="small" color={color} />;
}

/**
 * Enters Maestro mode and chooses whether it works in one workspace or in all of
 * them. In Maestro mode the same control leaves the mode.
 */
export function MaestroModeControl({
  agentId,
  serverId,
  isMaestro,
  scope,
  surface = "toolbar",
}: {
  agentId: string;
  serverId: string;
  isMaestro: boolean;
  scope: "workspace" | "all";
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

  const select = useCallback(
    (mode: "maestro" | "agent", nextScope?: "workspace" | "all") => {
      if (!client || pending) return;
      setPending(true);
      void client
        .setAgentChatMode(agentId, mode, { timeout: 30_000, scope: nextScope })
        .catch((error: unknown) => {
          console.warn("[MaestroModeControl] Failed to switch mode", error);
          toast.error(t("composer.maestroControl.failed"));
        })
        .finally(() => setPending(false));
    },
    [agentId, client, pending, t, toast],
  );

  const selectWorkspace = useCallback(() => select("maestro", "workspace"), [select]);
  const selectAll = useCallback(() => select("maestro", "all"), [select]);
  const exitMaestro = useCallback(() => select("agent"), [select]);

  const title = t("composer.maestroControl.title");
  let value = title;
  if (isMaestro) {
    value =
      scope === "all" ? t("composer.maestroControl.all") : t("composer.maestroControl.workspace");
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen} compactMode="sheet">
      <DropdownMenuTrigger
        testID="composer-maestro-mode-control"
        disabled={disabled}
        accessibilityLabel={t("composer.maestroControl.label")}
        accessibilityRole="button"
        style={triggerStyle}
      >
        <AgentControlTriggerFace
          icon={pending ? PendingGlyph : Sparkles}
          surface={surface}
          label={surface === "sheet" ? title : value}
          value={value}
          showToolbarLabel
          showSheetValue={surface === "sheet" && value !== title}
          inlineCaret={surface === "toolbar" && presentation.showCarets}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="end"
        offset={8}
        width={280}
        sheetTitle={t("composer.maestroControl.title")}
        testID="composer-maestro-mode-menu"
      >
        <DropdownMenuLabel>{t("composer.maestroControl.title")}</DropdownMenuLabel>
        <DropdownMenuItem
          testID="composer-maestro-mode-workspace"
          selected={isMaestro && scope === "workspace"}
          onSelect={selectWorkspace}
        >
          {t("composer.maestroControl.workspace")}
        </DropdownMenuItem>
        <DropdownMenuItem
          testID="composer-maestro-mode-all"
          selected={isMaestro && scope === "all"}
          onSelect={selectAll}
        >
          {t("composer.maestroControl.all")}
        </DropdownMenuItem>
        {isMaestro ? (
          <DropdownMenuItem testID="composer-maestro-mode-exit" onSelect={exitMaestro}>
            {t("composer.maestroControl.exit")}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
