import type { AttachmentMetadata, UserComposerAttachment } from "@/attachments/types";
import type { AgentInputDraft } from "@/composer/draft/input-draft";
import type { UserMessageItem } from "@/types/stream";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";

export interface RewindComposerRestoreInput {
  text: string;
  images?: readonly AttachmentMetadata[];
  attachments?: UserMessageItem["attachments"];
}

type RewoundMessage = Pick<UserMessageItem, "text" | "attachments"> & {
  images?: AttachmentMetadata[];
};

interface RewindComposerRestoreContextValue {
  completeRewind: (message: RewoundMessage) => void;
}

interface RewindComposerRestoreProviderProps {
  restoreIfEmpty: AgentInputDraft["restoreIfEmpty"];
  onRewindComplete: (restoredComposerText: boolean) => void;
  children: ReactNode;
}

const RewindComposerRestoreContext = createContext<RewindComposerRestoreContextValue | null>(null);

export function composeRewoundAttachments(message: RewoundMessage): UserComposerAttachment[] {
  const attachments: UserComposerAttachment[] = (message.images ?? []).map((metadata) => ({
    kind: "image",
    metadata,
  }));
  for (const attachment of message.attachments ?? []) {
    if (attachment.type === "uploaded_file") {
      attachments.push({ kind: "file", attachment });
    } else {
      attachments.push({ kind: "agent_attachment", attachment });
    }
  }
  return attachments;
}

/** A draft the user already started wins, text and attachments alike. */
export function shouldRestoreRewindAttachments(input: {
  currentText: string;
  currentAttachments: readonly UserComposerAttachment[];
}): boolean {
  return input.currentText.length === 0 && input.currentAttachments.length === 0;
}

export function restoreComposerTextIfEmpty(input: {
  currentText: string;
  rewoundText: string;
}): string {
  return input.currentText.length === 0 ? input.rewoundText : input.currentText;
}

export function RewindComposerRestoreProvider({
  restoreIfEmpty,
  onRewindComplete,
  children,
}: RewindComposerRestoreProviderProps) {
  const completeRewind = useCallback(
    (message: RewoundMessage) => {
      const restored = restoreIfEmpty({
        text: message.text,
        attachments: composeRewoundAttachments(message),
      });
      onRewindComplete(restored && message.text.length > 0);
    },
    [onRewindComplete, restoreIfEmpty],
  );

  const value = useMemo(() => ({ completeRewind }), [completeRewind]);

  return (
    <RewindComposerRestoreContext.Provider value={value}>
      {children}
    </RewindComposerRestoreContext.Provider>
  );
}

export function useRewindComposerRestore(): RewindComposerRestoreContextValue | null {
  return useContext(RewindComposerRestoreContext);
}
