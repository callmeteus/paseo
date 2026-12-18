import { afterEach, expect, test } from "vitest";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import {
  buildDraftWorkspaceAttachmentScopeKey,
  resetWorkspaceAttachmentsStore,
  useWorkspaceAttachmentsStore,
} from "@/attachments/workspace-attachments-store";
import { sideChatDraftId } from "./draft-key";
import { seedSideChatContext } from "./open";

type ForkContextClient = Pick<DaemonClient, "buildAgentForkContext">;

function forkContextPayload(agentId: string) {
  return {
    requestId: "request-1",
    agentId,
    attachment: {
      type: "text" as const,
      mimeType: "text/plain" as const,
      contextKind: "chat_history" as const,
      title: "Chat history",
      text: "User: qual máquina?",
    },
    itemCount: 1,
    boundaryCursor: null,
    boundaryMessageId: null,
    error: null,
  };
}

afterEach(() => {
  resetWorkspaceAttachmentsStore();
});

test("seeds the side chat draft with the invoking chat's history", async () => {
  const calls: string[] = [];
  const client: ForkContextClient = {
    buildAgentForkContext: async (agentId) => {
      calls.push(agentId);
      return forkContextPayload(agentId);
    },
  };

  await seedSideChatContext({
    client,
    serverId: "host",
    workspaceId: "workspace-1",
    sourceAgentId: "agent-1",
    missingAttachmentMessage: "Chat context is unavailable.",
  });

  expect(calls).toEqual(["agent-1"]);
  const scopeKey = buildDraftWorkspaceAttachmentScopeKey(sideChatDraftId("workspace-1"));
  const attachments = useWorkspaceAttachmentsStore.getState().attachmentsByScope[scopeKey];
  expect(attachments).toHaveLength(1);
  expect(attachments?.[0]).toMatchObject({
    kind: "chat_history",
    id: `chat_history:${sideChatDraftId("workspace-1")}`,
    source: { serverId: "host", agentId: "agent-1" },
  });
});

test("replaces an older side chat history snapshot instead of stacking attachments", async () => {
  const client: ForkContextClient = {
    buildAgentForkContext: async (agentId) => forkContextPayload(agentId),
  };
  const input = {
    client,
    serverId: "host",
    workspaceId: "workspace-1",
    missingAttachmentMessage: "Chat context is unavailable.",
  };

  await seedSideChatContext({ ...input, sourceAgentId: "agent-1" });
  await seedSideChatContext({ ...input, sourceAgentId: "agent-2" });

  const scopeKey = buildDraftWorkspaceAttachmentScopeKey(sideChatDraftId("workspace-1"));
  const attachments = useWorkspaceAttachmentsStore.getState().attachmentsByScope[scopeKey];
  expect(attachments).toHaveLength(1);
  expect(attachments?.[0]).toMatchObject({
    kind: "chat_history",
    source: { agentId: "agent-2" },
  });
});
