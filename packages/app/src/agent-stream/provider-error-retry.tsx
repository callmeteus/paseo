import { useCallback, useId } from "react";
import { create } from "zustand";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { buildDraftStoreKey } from "@/stores/draft-keys";
import { useDraftStore } from "@/stores/draft-store";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { retryMessageIdForPrompt } from "@/agent-stream/retry-prompt-identity";

function agentRetryKey(serverId: string, agentId: string): string {
  return `${serverId}:${agentId}`;
}

interface ProviderErrorRetryStore {
  retryingByAgent: Record<string, string>;
  startRetry: (agentKey: string, cardId: string) => boolean;
  stopRetry: (agentKey: string, cardId: string) => void;
}

export const useProviderErrorRetryStore = create<ProviderErrorRetryStore>((set, get) => ({
  retryingByAgent: {},
  startRetry: (agentKey, cardId) => {
    if (get().retryingByAgent[agentKey]) return false;
    set((state) => ({
      retryingByAgent: { ...state.retryingByAgent, [agentKey]: cardId },
    }));
    return true;
  },
  stopRetry: (agentKey, cardId) => {
    if (get().retryingByAgent[agentKey] !== cardId) return;
    set((state) => {
      const retryingByAgent = { ...state.retryingByAgent };
      delete retryingByAgent[agentKey];
      return { retryingByAgent };
    });
  },
}));

/**
 * Re-sends the prompt the provider rejected. The daemon normally drops that turn and the
 * composer restores its text, so the draft is the preferred retry payload. The prompt is
 * also present in the transcript, so keep the button available with that text as a fallback:
 * a failed turn whose dropped-prompt event never reached the app used to leave the error
 * card with no visible retry, and the user had to type something to make it appear.
 *
 * When the failed prompt is still in the chat, reuse its client id so the retry rewinds
 * the error card instead of appending a second copy of a message the model never saw.
 */
export function ProviderErrorRetry({
  serverId,
  agentId,
  fallbackText,
  fallbackClientMessageId,
}: {
  serverId: string;
  agentId: string;
  fallbackText?: string;
  fallbackClientMessageId?: string;
}) {
  const { t } = useTranslation();
  const cardId = useId();
  const agentKey = agentRetryKey(serverId, agentId);
  const retryingCardId = useProviderErrorRetryStore(
    (state) => state.retryingByAgent[agentKey] ?? null,
  );
  const isAgentRetrying = retryingCardId !== null;
  const isThisRetrying = retryingCardId === cardId;
  const draftKey = buildDraftStoreKey({ serverId, agentId });
  const draftText = useDraftStore((state) => {
    const text = state.getDraftInput(draftKey)?.text;
    return typeof text === "string" && text.trim().length > 0 ? text : undefined;
  });
  const retryText = draftText ?? (fallbackText?.trim() ? fallbackText : undefined);

  const handleRetry = useCallback(() => {
    const text =
      useDraftStore.getState().getDraftInput(draftKey)?.text?.trim() || fallbackText?.trim();
    if (!text) return;
    const client = getHostRuntimeStore().getClient(serverId);
    if (!client) return;
    if (!useProviderErrorRetryStore.getState().startRetry(agentKey, cardId)) return;
    void (async () => {
      try {
        await client.sendAgentMessage(agentId, text, {
          messageId: retryMessageIdForPrompt(
            text,
            fallbackText
              ? { text: fallbackText.trim(), clientMessageId: fallbackClientMessageId }
              : null,
          ),
        });
        useDraftStore.getState().clearDraftInput({ draftKey });
      } catch (error) {
        console.warn("[ProviderErrorRetry] failed to resend the prompt", error);
      } finally {
        useProviderErrorRetryStore.getState().stopRetry(agentKey, cardId);
      }
    })();
  }, [agentId, agentKey, cardId, draftKey, fallbackClientMessageId, fallbackText, serverId]);

  return (
    <Button
      variant="outline"
      size="sm"
      testID="provider-error-retry"
      loading={isThisRetrying}
      disabled={isAgentRetrying || !retryText}
      onPress={handleRetry}
    >
      {isThisRetrying ? t("common.actions.retrying") : t("common.actions.retry")}
    </Button>
  );
}
