import type { ComponentType } from "react";
import { i18n } from "@/i18n/i18next";
import type { PanelDescriptor, PanelIconProps } from "@/panels/panel-registry";
import { draftTabLabel } from "@/panels/tab-labels";

export function buildDraftPanelDescriptor(input: {
  isCreating: boolean;
  pendingPrompt?: string | null;
  icon: ComponentType<PanelIconProps>;
  draftId?: string;
}): PanelDescriptor {
  const { icon, isCreating, pendingPrompt, draftId } = input;
  const newAgentLabel = draftId?.startsWith("side:")
    ? i18n.t("sideChat.title")
    : i18n.t("panels.draft.newAgent");
  const creatingLabel = draftTabLabel({ isCreating, pendingPrompt, newAgentLabel });
  if (isCreating) {
    return {
      label: creatingLabel,
      subtitle: i18n.t("panels.draft.creatingAgent"),
      tooltip: creatingLabel,
      titleState: "ready",
      icon,
      statusBucket: "running",
    };
  }

  return {
    label: newAgentLabel,
    subtitle: newAgentLabel,
    tooltip: newAgentLabel,
    titleState: "ready",
    icon,
    statusBucket: null,
  };
}
