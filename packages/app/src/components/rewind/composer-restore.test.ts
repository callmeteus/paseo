import { describe, expect, test } from "vitest";
import type { AttachmentMetadata } from "@/attachments/types";
import type { UploadedFileAttachment } from "@getpaseo/protocol/messages";
import { splitComposerAttachmentsForSubmit } from "@/composer/attachments/submit";
import {
  composeRewoundAttachments,
  restoreComposerTextIfEmpty,
  shouldRestoreRewindAttachments,
} from "./composer-restore";
import { shouldRestoreComposerForRewindMode } from "./rewind-mode";

describe("restoreComposerTextIfEmpty", () => {
  test("restores the rewound message when the composer is empty", () => {
    expect(
      restoreComposerTextIfEmpty({
        currentText: "",
        rewoundText: "message before rewind",
      }),
    ).toBe("message before rewind");
  });

  test("preserves an existing composer draft", () => {
    expect(
      restoreComposerTextIfEmpty({
        currentText: "keep this draft",
        rewoundText: "message before rewind",
      }),
    ).toBe("keep this draft");
  });
});

describe("shouldRestoreRewindAttachments", () => {
  test("restores when the composer has neither text nor attachments", () => {
    expect(shouldRestoreRewindAttachments({ currentText: "", currentAttachments: [] })).toBe(true);
  });

  test("keeps the draft when it already has text", () => {
    expect(shouldRestoreRewindAttachments({ currentText: "draft", currentAttachments: [] })).toBe(
      false,
    );
  });

  test("keeps the draft when it already has attachments", () => {
    expect(
      shouldRestoreRewindAttachments({
        currentText: "",
        currentAttachments: [{ kind: "quote", text: "quoted" }],
      }),
    ).toBe(false);
  });
});

describe("shouldRestoreComposerForRewindMode", () => {
  test("restores only conversation-mutating rewind modes", () => {
    expect(shouldRestoreComposerForRewindMode("conversation")).toBe(true);
    expect(shouldRestoreComposerForRewindMode("files")).toBe(false);
    expect(shouldRestoreComposerForRewindMode("both")).toBe(true);
  });
});

const image: AttachmentMetadata = {
  id: "image-1",
  mimeType: "image/png",
  storageType: "web-indexeddb",
  storageKey: "image-1",
  fileName: "screenshot.png",
  createdAt: 1,
};
const file: UploadedFileAttachment = {
  type: "uploaded_file",
  id: "file-1",
  fileName: "notes.txt",
  mimeType: "text/plain",
  size: 5,
  path: "/uploads/notes.txt",
};

describe("composeRewoundAttachments", () => {
  test("restores images and uploaded files ready for resubmission", () => {
    const restored = composeRewoundAttachments({
      text: "Review these",
      images: [image],
      attachments: [file],
    });
    expect(restored).toEqual([
      { kind: "image", metadata: image },
      { kind: "file", attachment: file },
    ]);
    expect(splitComposerAttachmentsForSubmit(restored)).toEqual({
      images: [image],
      attachments: [file],
    });
  });

  test("keeps a workspace file reference when resubmitting", () => {
    const reference = {
      type: "text",
      mimeType: "text/plain",
      title: "index.ts",
      text: "Workspace file: src/index.ts",
    } as const;
    const restored = composeRewoundAttachments({ text: "", attachments: [reference] });
    expect(splitComposerAttachmentsForSubmit(restored).attachments).toEqual([reference]);
  });

  test("restores an image-only message", () => {
    expect(
      composeRewoundAttachments({
        text: "",
        images: [image],
      }),
    ).toEqual([{ kind: "image", metadata: image }]);
  });

  test("keeps text-only messages free of attachments", () => {
    expect(
      composeRewoundAttachments({
        text: "hello",
      }),
    ).toEqual([]);
  });
});
