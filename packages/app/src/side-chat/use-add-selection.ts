import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useDraftStore } from "@/stores/draft-store";
import { openSideChatFromAgent } from "./open";
import { sideChatDraftKey } from "./draft-key";

/** Quotes a selection into the workspace side chat and reveals its Explorer tab. */
export function useAddSelectionToSideChat(input: {
  serverId: string;
  workspaceId?: string | null;
  sourceAgentId?: string | null;
}) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const runtimeClient = useHostRuntimeClient(input.serverId);
  const workspaceId = input.workspaceId?.trim() || null;
  const sourceAgentId = input.sourceAgentId?.trim() || null;
  const addSelection = useCallback(
    (text: string) => {
      if (!workspaceId) return;
      void (async () => {
        await useDraftStore.getState().attachQuote({
          draftKey: sideChatDraftKey(input.serverId, workspaceId),
          text,
        });
        await openSideChatFromAgent({
          client: runtimeClient,
          serverId: input.serverId,
          workspaceId,
          sourceAgentId: sourceAgentId ?? "",
          isCompact,
          missingAttachmentMessage: t("message.actions.forkFailed"),
        });
      })();
    },
    [input.serverId, isCompact, runtimeClient, sourceAgentId, t, workspaceId],
  );
  return {
    addSelection: workspaceId ? addSelection : undefined,
    canAddSelection: workspaceId !== null,
  };
}
