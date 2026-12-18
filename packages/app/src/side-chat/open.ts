import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import {
  buildDraftWorkspaceAttachmentScopeKey,
  useWorkspaceAttachmentsStore,
} from "@/attachments/workspace-attachments-store";
import { buildChatHistoryAttachment } from "@/composer/chat-history-attachment";
import { useDraftStore } from "@/stores/draft-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";
import { showExplorerSidebar } from "@/workspace-tabs/explorer-sidebar";
import { sideChatDraftId, sideChatDraftKey } from "./draft-key";

/**
 * Attaches a snapshot of the source chat as the side chat's context attachment, so the
 * side chat answers with the conversation in view instead of starting from nothing.
 */
export async function seedSideChatContext(input: {
  client: Pick<DaemonClient, "buildAgentForkContext">;
  serverId: string;
  workspaceId: string;
  sourceAgentId: string;
  missingAttachmentMessage: string;
}): Promise<void> {
  const draftId = sideChatDraftId(input.workspaceId);
  const payload = await input.client.buildAgentForkContext(input.sourceAgentId);
  if (!payload.attachment) return;
  const attachment = buildChatHistoryAttachment({
    id: `chat_history:${draftId}`,
    serverId: input.serverId,
    agentId: input.sourceAgentId,
    payload,
    missingAttachmentMessage: input.missingAttachmentMessage,
  });
  const scopeKey = buildDraftWorkspaceAttachmentScopeKey(draftId);
  const store = useWorkspaceAttachmentsStore.getState();
  const existing = store.attachmentsByScope[scopeKey] ?? [];
  store.setWorkspaceAttachments({
    scopeKey,
    attachments: [...existing.filter((entry) => entry.kind !== "chat_history"), attachment],
  });
}

/**
 * Reveals the side chat as an ordinary tab in the Explorer sidebar. It is a real
 * agent draft, so it keeps the normal composer, transcript and model controls.
 */
export function openSideChat(input: {
  serverId: string;
  workspaceId: string;
  isCompact: boolean;
  draftText?: string;
}): string | null {
  const workspaceKey = buildWorkspaceTabPersistenceKey({
    serverId: input.serverId,
    workspaceId: input.workspaceId,
  });
  if (!workspaceKey) {
    return null;
  }
  const paneId = showExplorerSidebar({ isCompact: input.isCompact, workspaceKey });
  const draftKey = sideChatDraftKey(input.serverId, input.workspaceId);
  const argument = input.draftText?.trim();
  if (argument) {
    const current = useDraftStore.getState().getDraftInput(draftKey)?.text.trim() ?? "";
    useDraftStore
      .getState()
      .editDraftText({ draftKey, text: current ? `${current}\n${argument}` : argument });
  }
  return useWorkspaceLayoutStore.getState().openTab({
    workspaceKey,
    target: { kind: "draft", draftId: sideChatDraftId(input.workspaceId) },
    intent: "reveal",
    placement: paneId ? { mode: "pane", paneId } : undefined,
  });
}

/** Seeds the source chat's history into the side chat and reveals the side chat tab. */
export async function openSideChatFromAgent(input: {
  client: Pick<DaemonClient, "buildAgentForkContext"> | null;
  serverId: string;
  workspaceId: string | null | undefined;
  sourceAgentId: string;
  isCompact: boolean;
  draftText?: string;
  missingAttachmentMessage: string;
}): Promise<string | null> {
  const workspaceId = input.workspaceId?.trim();
  if (!workspaceId) return null;
  const sourceAgentId = input.sourceAgentId.trim();
  if (input.client && sourceAgentId) {
    try {
      await seedSideChatContext({
        client: input.client,
        serverId: input.serverId,
        workspaceId,
        sourceAgentId,
        missingAttachmentMessage: input.missingAttachmentMessage,
      });
    } catch (error) {
      console.warn("[side-chat] failed to attach chat context", error);
    }
  }
  return openSideChat({
    serverId: input.serverId,
    workspaceId,
    isCompact: input.isCompact,
    draftText: input.draftText,
  });
}
