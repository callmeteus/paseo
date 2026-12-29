import { describe, expect, it, vi } from "vitest";
import { createAgentQueueModel } from "@/agent-queue/model";
import { createLocalFileAttachmentStore } from "@/attachments/local-file-attachment-store";
import { queuedItem, startAgentQueueDaemon } from "@/test/agent-queue-daemon";
import { garbageCollectAttachments, persistAttachmentFromBytes } from "@/attachments/service";
import { __setAttachmentStoreForTests } from "@/attachments/store";
import { createTestAttachmentFileSystem } from "@/attachments/test-attachment-file-system";
import { FileUploadTooLargeError, RELAY_UPLOAD_MAX_BYTES } from "@/attachments/upload-limit";
import type {
  AgentAttachment,
  ForgeSearchItem,
  UploadedFileAttachment,
} from "@getpaseo/protocol/messages";
import type { StagedProviderSwitch } from "@/composer/provider-switch";
import type {
  AttachmentMetadata,
  ComposerAttachment,
  UserComposerAttachment,
  WorkspaceComposerAttachment,
} from "@/attachments/types";
import {
  appendSubmittedUserMessage,
  removeSubmittedUserMessage,
  type StreamItem,
} from "@/types/stream";
import {
  acceptMessageSubmission,
  beginMessageSubmission,
  rejectMessageSubmission,
  type MessageSubmissionRecord,
} from "@/composer/submission/model";
import {
  uploadFileAttachments,
  cancelComposerAgent,
  dispatchComposerAgentMessage,
  AcceptedComposerMessageError,
  editQueuedComposerMessage,
  enqueueComposerAgentMessage,
  findForgeItemByOption,
  isAttachmentSelectedForForgeItem,
  openComposerAttachment,
  pickAndPersistImages,
  queueComposerMessage,
  removeComposerAttachmentAtIndex,
  removeQueuedComposerMessage,
  reorderQueuedComposerMessages,
  sendQueuedComposerMessageNow,
  toggleForgeAttachment,
  toggleForgeAttachmentFromPicker,
  type MessageSubmissionWriter,
  type AttachmentPersister,
  type ComposerCancelClient,
  type ComposerSendClient,
  type QueueWriter,
  type QueuedComposerMessage,
} from "./actions";

const imageMetadata: AttachmentMetadata = {
  id: "img-1",
  mimeType: "image/png",
  storageType: "web-indexeddb",
  storageKey: "img-1",
  fileName: "img-1.png",
  byteSize: 42,
  createdAt: 1,
};

const issueItem: ForgeSearchItem = {
  kind: "issue",
  number: 101,
  title: "Fix composer attachments",
  url: "https://github.com/acme/paseo/issues/101",
  state: "open",
  body: "Issue body",
  labels: ["composer"],
  baseRefName: null,
  headRefName: null,
};

const prItem: ForgeSearchItem = {
  kind: "change_request",
  number: 202,
  title: "Refactor composer attachments",
  url: "https://github.com/acme/paseo/pull/202",
  state: "open",
  body: "PR body",
  labels: ["composer"],
  baseRefName: "main",
  headRefName: "composer-attachments",
};

function imageWithId(id: string): AttachmentMetadata {
  return { ...imageMetadata, id, storageKey: id, fileName: `${id}.png` };
}

function reviewWorkspaceAttachment(
  body: string,
): Extract<WorkspaceComposerAttachment, { kind: "review" }> {
  const attachment: Extract<AgentAttachment, { type: "review" }> = {
    type: "review",
    mimeType: "application/paseo-review",
    cwd: "/repo",
    mode: "uncommitted",
    baseRef: null,
    comments: [
      {
        filePath: "src/example.ts",
        side: "new",
        lineNumber: 41,
        body,
        context: {
          hunkHeader: "@@ -40,2 +40,2 @@",
          targetLine: {
            oldLineNumber: null,
            newLineNumber: 41,
            type: "add",
            content: "const value = newValue;",
          },
          lines: [
            {
              oldLineNumber: null,
              newLineNumber: 41,
              type: "add",
              content: "const value = newValue;",
            },
          ],
        },
      },
    ],
  };
  return {
    kind: "review",
    reviewDraftKey: `review:${body}`,
    commentCount: 1,
    attachment,
  };
}

function browserElementWorkspaceAttachment(): Extract<
  WorkspaceComposerAttachment,
  { kind: "browser_element" }
> {
  return {
    kind: "browser_element",
    attachment: {
      url: "https://example.com/page",
      selector: "button.primary",
      tag: "button",
      text: "Save",
      outerHTML: '<button class="primary">Save</button>',
      computedStyles: { display: "flex" },
      boundingRect: { x: 1, y: 2, width: 80, height: 32 },
      reactSource: null,
      parentChain: ["form.settings"],
      children: [],
      formatted: '<browser-element url="https://example.com/page">button.primary</browser-element>',
    },
  };
}

function createFakePersister(): AttachmentPersister & {
  blobCalls: Array<{ blob: Blob; mimeType: string; fileName: string | null }>;
  dataUrlCalls: Array<{ dataUrl: string; mimeType: string; fileName: string | null }>;
  fileUriCalls: Array<{ uri: string; mimeType: string; fileName: string | null }>;
  deletedBatches: AttachmentMetadata[][];
} {
  const blobCalls: Array<{ blob: Blob; mimeType: string; fileName: string | null }> = [];
  const dataUrlCalls: Array<{ dataUrl: string; mimeType: string; fileName: string | null }> = [];
  const fileUriCalls: Array<{ uri: string; mimeType: string; fileName: string | null }> = [];
  const deletedBatches: AttachmentMetadata[][] = [];
  return {
    blobCalls,
    dataUrlCalls,
    fileUriCalls,
    deletedBatches,
    persistFromBlob: async ({ blob, mimeType, fileName }) => {
      blobCalls.push({ blob, mimeType, fileName });
      return { ...imageMetadata, id: `blob-${blobCalls.length}` };
    },
    persistFromDataUrl: async ({ dataUrl, mimeType, fileName }) => {
      dataUrlCalls.push({ dataUrl, mimeType, fileName });
      return { ...imageMetadata, id: `data-url-${dataUrlCalls.length}` };
    },
    persistFromFileUri: async ({ uri, mimeType, fileName }) => {
      fileUriCalls.push({ uri, mimeType, fileName });
      return { ...imageMetadata, id: `uri-${fileUriCalls.length}` };
    },
    deleteAttachments: (metadata) => {
      deletedBatches.push(metadata);
    },
  };
}

interface FakeSendCall {
  agentId: string;
  text: string;
  options: {
    messageId: string;
    activeTurnBehavior?: "interrupt" | "steer" | "queue";
    providerSwitch?: StagedProviderSwitch;
    images?: Array<{ data: string; mimeType: string }>;
    attachments: AgentAttachment[];
  };
}

function createFakeSendClient(
  options: {
    rejection?: Error;
    beforeRejection?: (call: FakeSendCall) => void;
    uploadedImageAttachments?: boolean;
  } = {},
): ComposerSendClient & {
  calls: FakeSendCall[];
  uploadCalls: Array<{ fileName: string; mimeType: string; bytes: Uint8Array }>;
} {
  const calls: FakeSendCall[] = [];
  const uploadCalls: Array<{ fileName: string; mimeType: string; bytes: Uint8Array }> = [];
  return {
    calls,
    uploadCalls,
    isRelayed: false,
    getLastServerInfoMessage: () => ({
      features: { uploadedImageAttachments: options.uploadedImageAttachments ?? true },
    }),
    switchAgentProvider: () => Promise.reject(new Error("Unexpected provider switch")),
    switchAgentProviderAndSendLegacy: () => Promise.reject(new Error("Unexpected provider switch")),
    listAgentQueue: async () => ({ items: [] }),
    sendAgentMessage: async (agentId, text, opts) => {
      const call = { agentId, text, options: opts };
      calls.push(call);
      if (options.rejection) {
        options.beforeRejection?.(call);
        throw options.rejection;
      }
    },
    uploadFile: async (input) => {
      uploadCalls.push(input);
      return {
        requestId: `req-${uploadCalls.length}`,
        file: {
          type: "uploaded_file",
          id: `upload_${uploadCalls.length}`,
          fileName: input.fileName,
          mimeType: input.mimeType,
          size: input.bytes.byteLength,
          path: `/home/user/.paseo/uploads/upload_${uploadCalls.length}/${input.fileName}`,
        },
        error: null,
      };
    },
  };
}

interface FakeStream extends MessageSubmissionWriter {
  head: Map<string, StreamItem[]>;
  tail: Map<string, StreamItem[]>;
}

function createFakeStream(initialHead: Map<string, StreamItem[]> = new Map()): FakeStream {
  const fake: FakeStream = {
    head: new Map(initialHead),
    tail: new Map(),
    begin: (agentId, message) => {
      const current = readSubmission(fake, agentId);
      const stream = appendSubmittedUserMessage({
        tail: current.tail,
        head: current.head,
        message,
      });
      writeSubmission(fake, agentId, {
        ...stream,
        submissions: beginMessageSubmission(current.submissions, {
          clientMessageId: message.clientMessageId!,
        }),
      });
    },
    accept: (agentId, clientMessageId) => {
      const current = readSubmission(fake, agentId);
      writeSubmission(fake, agentId, {
        ...current,
        submissions: acceptMessageSubmission(current.submissions, clientMessageId),
      });
    },
    reject: (agentId, clientMessageId) => {
      const current = readSubmission(fake, agentId);
      const result = rejectMessageSubmission(current.submissions, clientMessageId);
      const stream =
        result.outcome === "rejected"
          ? removeSubmittedUserMessage({
              tail: current.tail,
              head: current.head,
              clientMessageId,
            })
          : current;
      writeSubmission(fake, agentId, { ...stream, submissions: result.submissions });
      return result.outcome;
    },
  };
  return fake;
}

const submissionsByFakeStream = new WeakMap<FakeStream, Map<string, MessageSubmissionRecord[]>>();

interface FakeSubmissionState {
  tail: StreamItem[];
  head: StreamItem[];
  submissions: MessageSubmissionRecord[];
}

function readSubmission(fake: FakeStream, agentId: string): FakeSubmissionState {
  return {
    tail: fake.tail.get(agentId) ?? [],
    head: fake.head.get(agentId) ?? [],
    submissions: submissionsByFakeStream.get(fake)?.get(agentId) ?? [],
  };
}

function writeSubmission(fake: FakeStream, agentId: string, state: FakeSubmissionState): void {
  fake.tail = new Map(fake.tail).set(agentId, state.tail);
  fake.head = new Map(fake.head).set(agentId, state.head);
  const submissions = submissionsByFakeStream.get(fake) ?? new Map();
  submissions.set(agentId, state.submissions);
  submissionsByFakeStream.set(fake, submissions);
}

const passthroughUploadImages = async (
  images: AttachmentMetadata[],
): Promise<UploadedFileAttachment[]> =>
  images.map((image) => ({
    type: "uploaded_file",
    id: `upload_${image.id}`,
    fileName: image.fileName ?? `${image.id}.png`,
    mimeType: image.mimeType,
    size: image.byteSize ?? 0,
    path: `/home/user/.paseo/uploads/upload_${image.id}/${image.fileName ?? `${image.id}.png`}`,
    role: "image",
  }));

function createFakeQueue(
  initial: Map<string, QueuedComposerMessage[]> = new Map(),
): QueueWriter & { state: Map<string, QueuedComposerMessage[]> } {
  const fake: QueueWriter & { state: Map<string, QueuedComposerMessage[]> } = {
    state: new Map(initial),
    read: (agentId) => fake.state.get(agentId) ?? [],
    write: (updater) => {
      fake.state = updater(fake.state);
    },
  };
  return fake;
}

describe("cancelComposerAgent", () => {
  function baseInput(): {
    client: ComposerCancelClient & { canceledIds: string[] };
    agentId: string;
    isAgentRunning: boolean;
    isConnected: boolean;
  } {
    const canceledIds: string[] = [];
    return {
      client: {
        canceledIds,
        cancelAgent: async (id) => {
          canceledIds.push(id);
        },
      },
      agentId: "agent",
      isAgentRunning: true,
      isConnected: true,
    };
  }

  it("returns the cancel request when the agent is running and connected", async () => {
    const input = baseInput();
    const result = cancelComposerAgent(input);
    expect(result).not.toBeNull();
    await result;
    expect(input.client.canceledIds).toEqual(["agent"]);
  });

  it("allows a second cancel request while the first is still running", async () => {
    const input = baseInput();
    await cancelComposerAgent(input);
    await cancelComposerAgent(input);
    expect(input.client.canceledIds).toEqual(["agent", "agent"]);
  });

  it("returns a rejected cancel request to the composer", async () => {
    const cancellationError = new Error("Provider rejected the interrupt");
    const input = baseInput();
    input.client.cancelAgent = async () => {
      throw cancellationError;
    };

    await expect(cancelComposerAgent(input)).rejects.toBe(cancellationError);
  });

  it("does nothing when the agent is not running", () => {
    const input = baseInput();
    const result = cancelComposerAgent({ ...input, isAgentRunning: false });
    expect(result).toBeNull();
    expect(input.client.canceledIds).toEqual([]);
  });

  it("does nothing when the agent is already being canceled", () => {
    const input = baseInput();
    const result = cancelComposerAgent({ ...input, isCancellingAgent: true });
    expect(result).toBeNull();
    expect(input.client.canceledIds).toEqual([]);
  });

  it("does nothing when disconnected or the client is null", () => {
    const input = baseInput();
    expect(cancelComposerAgent({ ...input, isConnected: false })).toBeNull();
    expect(cancelComposerAgent({ ...input, client: null })).toBeNull();
    expect(input.client.canceledIds).toEqual([]);
  });
});

describe("pickAndPersistImages", () => {
  it("returns [] when the picker yields nothing", async () => {
    const persister = createFakePersister();
    const result = await pickAndPersistImages({
      pickImages: async () => null,
      persister,
    });
    expect(result).toEqual([]);
    expect(persister.blobCalls).toEqual([]);
    expect(persister.fileUriCalls).toEqual([]);
  });

  it("persists blob sources via persistFromBlob with the picked mime type and file name", async () => {
    const persister = createFakePersister();
    const blob = new Blob(["image"]);
    const result = await pickAndPersistImages({
      pickImages: async () => [
        { source: { kind: "blob", blob }, mimeType: "image/png", fileName: "img-1.png" },
      ],
      persister,
    });
    expect(persister.blobCalls).toEqual([{ blob, mimeType: "image/png", fileName: "img-1.png" }]);
    expect(result.map((m) => m.id)).toEqual(["blob-1"]);
  });

  it("persists file_uri sources via persistFromFileUri", async () => {
    const persister = createFakePersister();
    const result = await pickAndPersistImages({
      pickImages: async () => [
        {
          source: { kind: "file_uri", uri: "/tmp/x.jpg" },
          mimeType: "image/jpeg",
          fileName: null,
        },
      ],
      persister,
    });
    expect(persister.fileUriCalls).toEqual([
      { uri: "/tmp/x.jpg", mimeType: "image/jpeg", fileName: null },
    ]);
    expect(result).toHaveLength(1);
  });

  it("persists data_url sources via persistFromDataUrl", async () => {
    const persister = createFakePersister();
    const dataUrl = "data:image/png;base64,AAEC";
    const result = await pickAndPersistImages({
      pickImages: async () => [
        {
          source: { kind: "data_url", dataUrl },
          mimeType: "image/png",
          fileName: "clipboard.png",
        },
      ],
      persister,
    });
    expect(persister.dataUrlCalls).toEqual([
      { dataUrl, mimeType: "image/png", fileName: "clipboard.png" },
    ]);
    expect(result).toHaveLength(1);
  });
});

describe("dispatchComposerAgentMessage", () => {
  it("awaits waitForAgentArchiveSettled before calling sendAgentMessage", async () => {
    const events: string[] = [];
    const baseClient = createFakeSendClient();
    const client: typeof baseClient = {
      ...baseClient,
      sendAgentMessage: async (...args) => {
        events.push("send");
        return baseClient.sendAgentMessage(...args);
      },
    };
    const stream = createFakeStream();
    let resolveSettled!: () => void;
    const settledPromise = new Promise<void>((resolve) => {
      resolveSettled = resolve;
    });

    const dispatchPromise = dispatchComposerAgentMessage({
      client,
      agentId: "agent-reopened",
      text: "follow up after reopen",
      attachments: [],
      uploadImages: async () => [],
      submission: stream,
      waitForAgentArchiveSettled: () => settledPromise,
    });

    setTimeout(() => {
      events.push("settled");
      resolveSettled();
    }, 0);

    await dispatchPromise;
    expect(events).toEqual(["settled", "send"]);
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]?.agentId).toBe("agent-reopened");
  });

  it("stamps only a steer optimistic row with the daemon active turn ID", async () => {
    const client = createFakeSendClient();
    const stream = createFakeStream();
    await dispatchComposerAgentMessage({
      client,
      agentId: "agent",
      text: "hello",
      attachments: [],
      uploadImages: async () => [],
      submission: stream,
      activeTurnBehavior: "steer",
      activeTurnId: "turn-1",
    });
    expect(stream.tail.get("agent")?.[0]).toMatchObject({ turnId: "turn-1" });
  });

  it("forwards the configured active-turn intent without provider capability checks", async () => {
    const client = createFakeSendClient();
    const stream = createFakeStream();

    await dispatchComposerAgentMessage({
      client,
      agentId: "agent",
      text: "steer this turn",
      attachments: [],
      uploadImages: async () => [],
      submission: stream,
      activeTurnBehavior: "steer",
    });

    expect(client.calls[0]?.options.activeTurnBehavior).toBe("steer");
  });

  it("never stamps a client-guessed turnId on optimistic user messages", async () => {
    const steerClient = createFakeSendClient();
    const steerStream = createFakeStream();
    await dispatchComposerAgentMessage({
      client: steerClient,
      agentId: "agent",
      text: "hello",
      attachments: [],
      uploadImages: async () => [],
      submission: steerStream,
      activeTurnBehavior: "steer",
    });
    expect(steerStream.tail.get("agent")?.[0]?.turnId).toBeUndefined();
    expect(steerClient.calls[0]?.options.activeTurnBehavior).toBe("steer");

    const slashStream = createFakeStream();
    await dispatchComposerAgentMessage({
      client: createFakeSendClient(),
      agentId: "claude-agent",
      text: "  /compact  ",
      attachments: [],
      uploadImages: async () => [],
      submission: slashStream,
      activeTurnBehavior: "steer",
    });
    expect(slashStream.tail.get("claude-agent")?.[0]?.turnId).toBeUndefined();

    const interruptStream = createFakeStream();
    await dispatchComposerAgentMessage({
      client: createFakeSendClient(),
      agentId: "codex-agent",
      text: "interrupt this turn",
      attachments: [],
      uploadImages: async () => [],
      submission: interruptStream,
      activeTurnBehavior: "interrupt",
    });
    expect(interruptStream.tail.get("codex-agent")?.[0]?.turnId).toBeUndefined();
  });

  it("rolls back optimistic steer message cleanly on host rejection", async () => {
    const rejection = new Error("Host rejected mid-turn prompt");
    const stream = createFakeStream();
    await expect(
      dispatchComposerAgentMessage({
        client: createFakeSendClient({ rejection }),
        agentId: "acp-agent",
        text: "rejected follow-up",
        attachments: [],
        uploadImages: async () => [],
        submission: stream,
        activeTurnBehavior: "steer",
      }),
    ).rejects.toBe(rejection);
    expect(stream.head.get("acp-agent")).toEqual([]);
    expect(stream.tail.get("acp-agent") ?? []).toEqual([]);
  });

  it("removes the submitted prompt when the host rejects it", async () => {
    const rejection = new Error("Host rejected prompt");
    const client = createFakeSendClient({ rejection });
    const stream = createFakeStream();

    await expect(
      dispatchComposerAgentMessage({
        client,
        agentId: "agent",
        text: "rejected prompt",
        attachments: [],
        uploadImages: passthroughUploadImages,
        submission: stream,
      }),
    ).rejects.toBe(rejection);

    expect(stream.head.get("agent")).toEqual([]);
    expect(stream.tail.get("agent") ?? []).toEqual([]);
  });

  it("rolls back an already-running force send when its RPC fails", async () => {
    const stream = createFakeStream();
    const transportError = new Error("Force send failed while the prior turn was running");
    const client = createFakeSendClient({ rejection: transportError });

    await expect(
      dispatchComposerAgentMessage({
        client,
        agentId: "agent",
        text: "force send",
        attachments: [],
        uploadImages: passthroughUploadImages,
        submission: stream,
      }),
    ).rejects.toBe(transportError);

    expect(stream.tail.get("agent") ?? []).toEqual([]);
  });

  it("does not swallow a transport error when submission state is missing", async () => {
    const transportError = new Error("Connection lost with unknown submission state");
    const client = createFakeSendClient({ rejection: transportError });
    const submission: MessageSubmissionWriter = {
      begin: () => {},
      accept: () => {},
      reject: () => "unknown",
    };

    await expect(
      dispatchComposerAgentMessage({
        client,
        agentId: "agent",
        text: "unknown state",
        attachments: [],
        uploadImages: passthroughUploadImages,
        submission,
      }),
    ).rejects.toBe(transportError);
  });

  it("surfaces an ambiguous failure even when a concurrent canonical echo was observed", async () => {
    const transportError = new Error("Connection lost after delivery may have occurred");
    const client = createFakeSendClient({ rejection: transportError });
    const submission: MessageSubmissionWriter = {
      begin: () => {},
      accept: () => {},
      reject: () => "accepted",
    };

    await expect(
      dispatchComposerAgentMessage({
        client,
        agentId: "agent",
        text: "ambiguous steer",
        attachments: [],
        uploadImages: passthroughUploadImages,
        submission,
        activeTurnBehavior: "steer",
      }),
    ).rejects.toMatchObject({
      name: "AcceptedComposerMessageError",
      message: transportError.message,
      originalError: transportError,
    });
  });

  it("sends text + uploaded images + structured attachments without inlining base64 and appends user_message to the tail when head is empty", async () => {
    const client = createFakeSendClient();
    const stream = createFakeStream();
    const image = imageWithId("img-2");

    await dispatchComposerAgentMessage({
      client,
      agentId: "agent",
      text: "send attachments",
      attachments: [
        { kind: "image", metadata: image },
        { kind: "github_pr", item: prItem },
      ],
      uploadImages: passthroughUploadImages,
      submission: stream,
    });

    expect(client.calls).toHaveLength(1);
    const [call] = client.calls;
    expect(call.agentId).toBe("agent");
    expect(call.text).toBe("send attachments");
    expect(call.options.images).toBeUndefined();
    const expectedPrAttachment = {
      type: "forge_change_request",
      mimeType: "application/paseo-forge-change-request",
      forge: "github",
      number: 202,
      title: "Refactor composer attachments",
      url: "https://github.com/acme/paseo/pull/202",
      body: "PR body",
      baseRefName: "main",
      headRefName: "composer-attachments",
    };
    expect(call.options.attachments).toEqual([
      expectedPrAttachment,
      {
        type: "uploaded_file",
        id: "upload_img-2",
        fileName: "img-2.png",
        mimeType: "image/png",
        size: 42,
        path: "/home/user/.paseo/uploads/upload_img-2/img-2.png",
        role: "image",
      },
    ]);

    expect(stream.head.get("agent")).toEqual([]);
    const tail = stream.tail.get("agent");
    expect(tail).toHaveLength(1);
    const userMessage = tail?.[0] as Extract<StreamItem, { kind: "user_message" }>;
    expect(userMessage.kind).toBe("user_message");
    expect(userMessage.text).toBe("send attachments");
    expect(userMessage.images).toEqual([image]);
    expect(userMessage.attachments).toEqual([expectedPrAttachment]);
    expect(userMessage.id).toBe(call.options.messageId);
    expect(userMessage.clientMessageId).toBe(call.options.messageId);
    expect(userMessage.messageId).toBeUndefined();
  });

  it("can send legacy GitHub attachment payloads for old daemons", async () => {
    const client = createFakeSendClient();
    const stream = createFakeStream();

    await dispatchComposerAgentMessage({
      client,
      agentId: "agent",
      text: "send old attachment",
      attachments: [{ kind: "forge_change_request", item: prItem }],
      attachmentSubmitFormat: "legacy-github",
      uploadImages: passthroughUploadImages,
      submission: stream,
    });

    expect(client.calls[0].options.attachments).toEqual([
      {
        type: "github_pr",
        mimeType: "application/github-pr",
        number: 202,
        title: "Refactor composer attachments",
        url: "https://github.com/acme/paseo/pull/202",
        body: "PR body",
        baseRefName: "main",
        headRefName: "composer-attachments",
      },
    ]);
  });

  it("appends to the existing head when one is present", async () => {
    const existingItem: StreamItem = {
      kind: "user_message",
      id: "prior",
      text: "prior",
      timestamp: new Date(0),
    };
    const stream = createFakeStream(new Map([["agent", [existingItem]]]));
    const client = createFakeSendClient();

    await dispatchComposerAgentMessage({
      client,
      agentId: "agent",
      text: "next message",
      attachments: [],
      uploadImages: passthroughUploadImages,
      submission: stream,
    });

    expect(stream.head.get("agent")).toHaveLength(2);
    expect(stream.tail.get("agent")).toEqual([]);
  });

  it("submits empty attachments and omits inline images when no attachments are provided", async () => {
    const client = createFakeSendClient();
    const stream = createFakeStream();

    await dispatchComposerAgentMessage({
      client,
      agentId: "agent",
      text: "plain message",
      attachments: [],
      uploadImages: passthroughUploadImages,
      submission: stream,
    });

    expect(client.calls[0]?.options.images).toBeUndefined();
    expect(client.calls[0]?.options.attachments).toEqual([]);
  });

  it("serializes workspace review attachments through the structured attachment path", async () => {
    const client = createFakeSendClient();
    const stream = createFakeStream();
    const review = reviewWorkspaceAttachment("Please simplify this.");

    await dispatchComposerAgentMessage({
      client,
      agentId: "agent",
      text: "review this",
      attachments: [review],
      uploadImages: passthroughUploadImages,
      submission: stream,
    });

    expect(client.calls[0]?.options.attachments).toEqual([review.attachment]);
    expect(client.calls[0]?.options.images).toBeUndefined();
  });

  it("serializes browser_element workspace attachments as text attachments at the wire boundary", async () => {
    const client = createFakeSendClient();
    const stream = createFakeStream();
    const browserElement = browserElementWorkspaceAttachment();

    await dispatchComposerAgentMessage({
      client,
      agentId: "agent",
      text: "inspect element",
      attachments: [browserElement],
      uploadImages: passthroughUploadImages,
      submission: stream,
    });

    expect(client.calls[0]?.options.attachments).toEqual([
      {
        type: "text",
        mimeType: "text/plain",
        title: "Browser element · button",
        text: browserElement.attachment.formatted,
      },
    ]);
  });
});

describe("enqueueComposerAgentMessage", () => {
  it("awaits archive settlement before sending a queued message", async () => {
    const events: string[] = [];
    const baseClient = createFakeSendClient();
    const client: typeof baseClient = {
      ...baseClient,
      sendAgentMessage: async (...args) => {
        events.push("send");
        return baseClient.sendAgentMessage(...args);
      },
    };
    let resolveSettled!: () => void;
    const settledPromise = new Promise<void>((resolve) => {
      resolveSettled = resolve;
    });

    const enqueuePromise = enqueueComposerAgentMessage({
      client,
      agentId: "agent-reopened",
      text: "follow up after reopen",
      attachments: [],
      waitForAgentArchiveSettled: () => settledPromise,
    });

    setTimeout(() => {
      events.push("settled");
      resolveSettled();
    }, 0);

    await enqueuePromise;
    expect(events).toEqual(["settled", "send"]);
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]?.agentId).toBe("agent-reopened");
  });

  it("keeps all queued images available when garbage collection runs during upload", async () => {
    const fileSystem = createTestAttachmentFileSystem();
    const store = createLocalFileAttachmentStore({
      storageType: "native-file",
      baseDirectoryName: "attachments",
      fileSystem,
      resolvePreviewUrl: async (attachment) => attachment.storageKey,
    });
    __setAttachmentStoreForTests(store);
    try {
      const first = await persistAttachmentFromBytes({
        id: "first",
        bytes: new Uint8Array([1]),
        mimeType: "image/png",
      });
      const second = await persistAttachmentFromBytes({
        id: "second",
        bytes: new Uint8Array([2]),
        mimeType: "image/png",
      });
      const client = createFakeSendClient();

      await enqueueComposerAgentMessage({
        client: {
          ...client,
          async uploadFile(input) {
            if (client.uploadCalls.length === 0) {
              // Draft has already been cleared before the queue action runs.
              await garbageCollectAttachments({ referencedIds: new Set() });
            }
            return await client.uploadFile(input);
          },
        },
        agentId: "agent",
        text: "follow up",
        attachments: [
          { kind: "image", metadata: first },
          { kind: "image", metadata: second },
        ],
      });

      expect(client.uploadCalls.map(({ bytes }) => Array.from(bytes))).toEqual([[1], [2]]);
      expect(client.calls[0]?.options).toMatchObject({
        activeTurnBehavior: "queue",
        attachments: [{ role: "image" }, { role: "image" }],
      });

      await garbageCollectAttachments({ referencedIds: new Set() });
      expect(fileSystem.files.size).toBe(0);
    } finally {
      __setAttachmentStoreForTests(null);
    }
  });

  it("hands a trimmed message to the host queue without adding a timeline row", async () => {
    const client = createFakeSendClient();
    const review = reviewWorkspaceAttachment("Queued review.");

    await enqueueComposerAgentMessage({
      client,
      agentId: "agent",
      text: "  queue this  ",
      attachments: [{ kind: "image", metadata: imageWithId("img-queue") }, review],
      uploadImages: passthroughUploadImages,
    });

    expect(client.calls).toEqual([
      {
        agentId: "agent",
        text: "queue this",
        options: {
          messageId: expect.any(String),
          activeTurnBehavior: "queue",
          attachments: [
            review.attachment,
            expect.objectContaining({
              type: "uploaded_file",
              id: "upload_img-queue",
              role: "image",
            }),
          ],
        },
      },
    ]);
  });

  it("sends nothing for an empty message with no attachments", async () => {
    const client = createFakeSendClient();

    await enqueueComposerAgentMessage({ client, agentId: "agent", text: "  ", attachments: [] });

    expect(client.calls).toEqual([]);
  });

  it("queues a staged provider switch with the message so the host runs it on that provider", async () => {
    const client = createFakeSendClient();
    let queuedSwitches = 0;
    const stagedProviderSwitch = {
      provider: "codex",
      model: "gpt-5.4",
      modeId: "auto",
      thinkingOptionId: null,
      providerOptions: { fast_mode: true },
    };

    const input: Parameters<typeof enqueueComposerAgentMessage>[0] = {
      client,
      agentId: "agent",
      text: "do Z",
      attachments: [],
      stagedProviderSwitch,
      onProviderSwitchQueued: () => {
        queuedSwitches += 1;
      },
    };
    await enqueueComposerAgentMessage(input);
    // Nothing to send leaves the switch with the composer.
    await enqueueComposerAgentMessage({ ...input, text: " " });

    expect(queuedSwitches).toBe(1);
    expect(client.calls).toEqual([
      {
        agentId: "agent",
        text: "do Z",
        options: {
          messageId: expect.any(String),
          activeTurnBehavior: "queue",
          providerSwitch: stagedProviderSwitch,
          attachments: [],
        },
      },
    ]);
  });

  it("rejects when the host refuses the message", async () => {
    const rejection = new Error("Agent not found");
    const client = createFakeSendClient({ rejection });

    await expect(
      enqueueComposerAgentMessage({ client, agentId: "agent", text: "hello", attachments: [] }),
    ).rejects.toBe(rejection);
  });

  it("shows an optimistic row immediately during upload and send, disables it while pending, and reconciles or rolls back cleanly", async () => {
    const daemon = await startAgentQueueDaemon();
    try {
      await daemon.publish("agent", {
        held: true,
        items: [queuedItem("existing", { seq: 1, held: true })],
      });
      const model = createAgentQueueModel({
        serverId: "host",
        agentId: "agent",
        host: daemon.host,
      });
      model.subscribe(() => {});
      await daemon.settle();
      expect(model.getSnapshot().held).toBe(true);

      let releaseUpload!: () => void;
      const uploadGate = new Promise<void>((resolve) => {
        releaseUpload = resolve;
      });
      let sentMessageId = "";
      let sendFailure: Error | null = null;
      const sendClient: Parameters<typeof enqueueComposerAgentMessage>[0]["client"] = {
        ...createFakeSendClient(),
        sync: daemon.client.sync,
        sendAgentMessage: async (_agentId, text, options) => {
          sentMessageId = options.messageId;
          if (sendFailure) throw sendFailure;
          await daemon.publish("agent", {
            held: false,
            items: [
              queuedItem("existing", { seq: 1 }),
              queuedItem(options.messageId, { seq: 2, text, attachments: options.attachments }),
            ],
          });
        },
      };

      // Row appears immediately while image upload is still in flight, clears held, and is busy.
      const pending = enqueueComposerAgentMessage({
        client: sendClient,
        agentId: "agent",
        text: "follow up",
        attachments: [{ kind: "image", metadata: imageWithId("img-1") }],
        uploadImages: async (images) => {
          await uploadGate;
          return passthroughUploadImages(images);
        },
      });

      const duringUpload = model.getSnapshot();
      expect(duringUpload.held).toBe(false);
      expect(duringUpload.items).toHaveLength(2);
      expect(duringUpload.items[1]).toMatchObject({
        text: "follow up",
        state: "queued",
        attachments: [expect.objectContaining({ id: "img-1", role: "image" })],
      });
      expect(duringUpload.busy.has(duringUpload.items[1]!.id)).toBe(true);

      releaseUpload();
      await pending;
      await daemon.settle();

      // Reconciled cleanly to authoritative server row with zero duplicates and busy cleared.
      const firstMessageId = sentMessageId;
      expect(model.getSnapshot().items.map((item) => item.id)).toEqual([
        "existing",
        firstMessageId,
      ]);
      expect(model.getSnapshot().busy).toEqual(new Set());

      // A failed send rolls back its optimistic row immediately.
      sendFailure = new Error("Send rejected");
      await expect(
        enqueueComposerAgentMessage({
          client: sendClient,
          agentId: "agent",
          text: "will fail",
          attachments: [],
        }),
      ).rejects.toThrow("Send rejected");
      expect(model.getSnapshot().items.map((item) => item.id)).toEqual([
        "existing",
        firstMessageId,
      ]);
      expect(model.getSnapshot().busy).toEqual(new Set());
    } finally {
      await daemon.close();
    }
  });
});

describe("queueComposerMessage", () => {
  it("queues a trimmed message under the agent id and returns the new entry", () => {
    const queue = createFakeQueue();
    const result = queueComposerMessage({
      agentId: "agent",
      text: "  draft  ",
      attachments: [],
      queue,
    });

    expect(result.queued?.text).toBe("draft");
    expect(queue.state.get("agent")).toEqual([
      { id: result.queued?.id, text: "draft", attachments: [] },
    ]);
  });

  it("does not queue an empty message with no attachments", () => {
    const queue = createFakeQueue();
    const result = queueComposerMessage({
      agentId: "agent",
      text: "   ",
      attachments: [],
      queue,
    });
    expect(result.queued).toBeNull();
    expect(queue.state.get("agent")).toBeUndefined();
  });

  it("captures workspace review attachments at queue time alongside user attachments", () => {
    const queue = createFakeQueue();
    const review = reviewWorkspaceAttachment("Initial queued review.");
    const image = imageWithId("img-queue");
    queueComposerMessage({
      agentId: "agent",
      text: "queue this",
      attachments: [{ kind: "image", metadata: image }, review],
      queue,
    });

    expect(queue.state.get("agent")?.[0]?.attachments).toEqual([
      { kind: "image", metadata: image },
      review,
    ]);
  });
});

describe("reorderQueuedComposerMessages", () => {
  const queued = (id: string): QueuedComposerMessage => ({ id, text: id, attachments: [] });

  it("reorders one agent's queue and leaves the others in place", () => {
    const queue = createFakeQueue(
      new Map([
        ["agent", [queued("a"), queued("b"), queued("c")]],
        ["other", [queued("z")]],
      ]),
    );

    reorderQueuedComposerMessages({
      agentId: "agent",
      orderedIds: ["c", "a", "b"],
      queue,
    });

    expect(queue.state.get("agent")?.map((item) => item.id)).toEqual(["c", "a", "b"]);
    expect(queue.state.get("other")?.map((item) => item.id)).toEqual(["z"]);
  });

  it("keeps a message that arrived while the row was moving and drops one already sent", () => {
    const queue = createFakeQueue(new Map([["agent", [queued("a"), queued("b"), queued("c")]]]));

    reorderQueuedComposerMessages({
      agentId: "agent",
      orderedIds: ["gone", "b", "a"],
      queue,
    });

    expect(queue.state.get("agent")?.map((item) => item.id)).toEqual(["b", "a", "c"]);
  });

  it("leaves the queue object in place when the order did not change", () => {
    const items = [queued("a"), queued("b")];
    const queue = createFakeQueue(new Map([["agent", items]]));
    const before = queue.state;

    reorderQueuedComposerMessages({
      agentId: "agent",
      orderedIds: ["a", "b"],
      queue,
    });

    expect(queue.state).toBe(before);
  });
});

describe("removeQueuedComposerMessage", () => {
  it("drops the selected item and keeps the rest of the queue", () => {
    const queue = createFakeQueue(
      new Map([
        [
          "agent",
          [
            { id: "keep", text: "stay", attachments: [] },
            { id: "drop", text: "go", attachments: [] },
          ],
        ],
      ]),
    );
    const markRemoved = vi.fn();
    queue.markRemoved = markRemoved;

    expect(removeQueuedComposerMessage({ agentId: "agent", messageId: "drop", queue })).toBe(true);
    expect(markRemoved).toHaveBeenCalledWith("agent", "drop");
    expect(queue.state.get("agent")).toEqual([{ id: "keep", text: "stay", attachments: [] }]);
  });

  it("leaves the queue untouched when the message is already gone", () => {
    const queue = createFakeQueue(
      new Map([["agent", [{ id: "keep", text: "stay", attachments: [] }]]]),
    );
    const before = queue.state;

    expect(removeQueuedComposerMessage({ agentId: "agent", messageId: "missing", queue })).toBe(
      false,
    );
    expect(queue.state).toBe(before);
  });
});

describe("editQueuedComposerMessage", () => {
  it("returns null and leaves the queue untouched when the message id is missing", () => {
    const queue = createFakeQueue(
      new Map([["agent", [{ id: "other", text: "other", attachments: [] }]]]),
    );
    const result = editQueuedComposerMessage({ agentId: "agent", messageId: "missing", queue });
    expect(result).toBeNull();
    expect(queue.state.get("agent")).toHaveLength(1);
  });

  it("returns the text and only user attachments, removing the queued entry", () => {
    const review = reviewWorkspaceAttachment("Queued snapshot.");
    const image = imageWithId("img-queued-edit");
    const queue = createFakeQueue(
      new Map([
        [
          "agent",
          [
            {
              id: "msg-1",
              text: "queued draft",
              attachments: [{ kind: "image", metadata: image }, review],
            },
          ],
        ],
      ]),
    );

    const result = editQueuedComposerMessage({ agentId: "agent", messageId: "msg-1", queue });
    expect(result).toEqual({
      text: "queued draft",
      attachments: [{ kind: "image", metadata: image }],
    });
    expect(queue.state.get("agent")).toEqual([]);
  });
});

describe("sendQueuedComposerMessageNow", () => {
  it("returns missing without submitting when the message id is gone", async () => {
    const queue = createFakeQueue();
    const submitted: Array<{ text: string; attachments: ComposerAttachment[] }> = [];
    const result = await sendQueuedComposerMessageNow({
      agentId: "agent",
      messageId: "msg-1",
      queue,
      submitMessage: async (input) => {
        submitted.push(input);
      },
    });
    expect(result).toEqual({ status: "missing" });
    expect(submitted).toEqual([]);
  });

  it("removes the queued entry and submits its text + attachments", async () => {
    const review = reviewWorkspaceAttachment("Queued for send.");
    const queue = createFakeQueue(
      new Map([["agent", [{ id: "msg-1", text: "send me", attachments: [review] }]]]),
    );
    const submitted: Array<{
      text: string;
      attachments: ComposerAttachment[];
      messageId: string;
    }> = [];
    const result = await sendQueuedComposerMessageNow({
      agentId: "agent",
      messageId: "msg-1",
      queue,
      submitMessage: async (input) => {
        submitted.push(input);
      },
    });
    expect(result).toEqual({ status: "submitted" });
    expect(queue.state.get("agent")).toEqual([]);
    expect(submitted).toEqual([{ text: "send me", attachments: [review], messageId: "msg-1" }]);
  });

  it("keeps the entry removed when delivery was accepted but the RPC response was lost", async () => {
    const queue = createFakeQueue(
      new Map([["agent", [{ id: "msg-1", text: "already delivered", attachments: [] }]]]),
    );
    const markRemoved = vi.fn();
    const restore = vi.fn();
    queue.markRemoved = markRemoved;
    queue.restore = restore;

    const result = await sendQueuedComposerMessageNow({
      agentId: "agent",
      messageId: "msg-1",
      queue,
      submitMessage: async () => {
        throw new AcceptedComposerMessageError(new Error("connection lost after delivery"));
      },
    });

    expect(result).toEqual({ status: "submitted" });
    expect(queue.state.get("agent")).toEqual([]);
    expect(markRemoved).toHaveBeenCalledWith("agent", "msg-1");
    expect(restore).not.toHaveBeenCalled();
  });

  it("puts a busy foreground turn back on the queue without a send error", async () => {
    const queue = createFakeQueue(
      new Map([["agent", [{ id: "msg-1", text: "espera o turno", attachments: [] }]]]),
    );
    const result = await sendQueuedComposerMessageNow({
      agentId: "agent",
      messageId: "msg-1",
      queue,
      submitMessage: async () => {
        throw new Error("A foreground turn is already active");
      },
    });
    expect(result).toEqual({ status: "queued" });
    expect(queue.state.get("agent")).toEqual([
      { id: "msg-1", text: "espera o turno", attachments: [] },
    ]);
  });

  it("restores the queued entry to the front and surfaces the error message on failure", async () => {
    const queue = createFakeQueue(
      new Map([
        [
          "agent",
          [
            { id: "msg-1", text: "first", attachments: [] },
            { id: "msg-2", text: "second", attachments: [] },
          ],
        ],
      ]),
    );
    const result = await sendQueuedComposerMessageNow({
      agentId: "agent",
      messageId: "msg-1",
      queue,
      submitMessage: async () => {
        throw new Error("network down");
      },
    });
    expect(result).toEqual({ status: "failed", errorMessage: "network down" });
  });

  it("hides a session ping timeout behind the send-failure copy", async () => {
    const queue = createFakeQueue(
      new Map([["agent", [{ id: "msg-1", text: "first", attachments: [] }]]]),
    );
    const result = await sendQueuedComposerMessageNow({
      agentId: "agent",
      messageId: "msg-1",
      queue,
      submitMessage: async () => {
        throw new Error("No response to ping after 15000ms");
      },
      failedToSendMessage: "Failed to send message",
    });
    expect(result).toEqual({ status: "failed", errorMessage: "Failed to send message" });
  });
});

describe("attachments restored from a queued message", () => {
  const uploadedImage: Extract<AgentAttachment, { type: "uploaded_file" }> = {
    type: "uploaded_file",
    id: "upload_restored",
    fileName: "photo.png",
    mimeType: "image/png",
    size: 42,
    path: "/home/user/.paseo/uploads/upload_restored/photo.png",
    role: "image",
  };
  const restoredImage: UserComposerAttachment = {
    kind: "agent_attachment",
    attachment: uploadedImage,
  };
  const restoredIssue: UserComposerAttachment = {
    kind: "agent_attachment",
    attachment: {
      type: "forge_issue",
      mimeType: "application/paseo-forge-issue",
      forge: "github",
      number: issueItem.number,
      title: issueItem.title,
      url: issueItem.url,
    },
  };

  it("queues the same uploaded image again without uploading it", async () => {
    const client = createFakeSendClient();

    await enqueueComposerAgentMessage({
      client,
      agentId: "agent",
      text: "again",
      attachments: [restoredImage],
    });

    expect(client.uploadCalls).toEqual([]);
    expect(client.calls[0]?.options.attachments).toEqual([uploadedImage]);
  });

  it("shows a sent uploaded image as an image on the optimistic message", async () => {
    const client = createFakeSendClient();
    const stream = createFakeStream();

    await dispatchComposerAgentMessage({
      client,
      agentId: "agent",
      text: "look",
      attachments: [restoredImage],
      submission: stream,
    });

    const { type: _type, role: _role, ...upload } = uploadedImage;
    const shown = [...(stream.tail.get("agent") ?? []), ...(stream.head.get("agent") ?? [])];
    expect(shown).toEqual([
      expect.objectContaining({ images: [{ ...upload, storageType: "daemon-upload" }] }),
    ]);
    expect(client.uploadCalls).toEqual([]);
    expect(client.calls[0]?.options.attachments).toEqual([uploadedImage]);
  });

  it("clears the optimistic timeline bubble when a direct send is queued behind a boundary", async () => {
    const client = createFakeSendClient();
    client.sendAgentMessage = async (agentId, text, options) => {
      client.calls.push({ agentId, text, options });
      return { deliveryStatus: "queued", messageId: options.messageId };
    };
    const stream = createFakeStream();

    await dispatchComposerAgentMessage({
      client,
      agentId: "agent",
      text: "follow up",
      attachments: [],
      submission: stream,
      activeTurnBehavior: "interrupt",
    });

    expect(stream.tail.get("agent") ?? []).toEqual([]);
    expect(stream.head.get("agent") ?? []).toEqual([]);
  });

  it("clears the optimistic timeline bubble and settles staged switch via queued callback when a direct provider switch is queued", async () => {
    const client = createFakeSendClient();
    client.switchAgentProviderAndSendLegacy = async () => ({ deliveryStatus: "queued" });
    const stream = createFakeStream();
    let committed = 0;
    let queued = 0;

    await dispatchComposerAgentMessage({
      client,
      agentId: "agent",
      text: "switch later",
      attachments: [],
      submission: stream,
      currentProvider: "claude",
      stagedProviderSwitch: {
        provider: "codex",
        model: null,
        thinkingOptionId: null,
        modeId: null,
        providerOptions: {},
      },
      onProviderSwitchCommitted: () => {
        committed += 1;
      },
      onProviderSwitchQueued: () => {
        queued += 1;
      },
    });

    expect(committed).toBe(0);
    expect(queued).toBe(1);
    expect(stream.tail.get("agent") ?? []).toEqual([]);
    expect(stream.head.get("agent") ?? []).toEqual([]);
  });

  it("counts a restored forge item as selected and toggles it off", () => {
    expect(isAttachmentSelectedForForgeItem([restoredIssue], issueItem)).toBe(true);
    expect(isAttachmentSelectedForForgeItem([restoredIssue], prItem)).toBe(false);
    expect(toggleForgeAttachment([restoredIssue], issueItem)).toEqual([]);
  });

  it("opens the URL of a restored forge item", () => {
    const urls: string[] = [];
    openComposerAttachment({
      attachment: restoredIssue,
      setLightboxMetadata: () => {
        throw new Error("unexpected lightbox call");
      },
      openWorkspaceAttachment: () => false,
      openExternalUrl: (url) => urls.push(url),
    });
    expect(urls).toEqual([issueItem.url]);
  });
});

describe("removeComposerAttachmentAtIndex", () => {
  it("removes an image attachment and asks the persister to delete the underlying metadata", () => {
    const image = imageWithId("img-remove");
    const persister = createFakePersister();
    const next = removeComposerAttachmentAtIndex({
      attachments: [{ kind: "image", metadata: image }] satisfies UserComposerAttachment[],
      index: 0,
      deleteAttachments: persister.deleteAttachments,
    });
    expect(next).toEqual([]);
    expect(persister.deletedBatches).toEqual([[image]]);
  });

  it("removes a github attachment without scheduling any storage deletes", () => {
    const persister = createFakePersister();
    const next = removeComposerAttachmentAtIndex({
      attachments: [
        { kind: "github_issue", item: issueItem },
        { kind: "github_pr", item: prItem },
      ] satisfies UserComposerAttachment[],
      index: 0,
      deleteAttachments: persister.deleteAttachments,
    });
    expect(next).toEqual([{ kind: "github_pr", item: prItem }]);
    expect(persister.deletedBatches).toEqual([]);
  });
});

describe("openComposerAttachment", () => {
  it("opens the lightbox for image attachments", () => {
    const image = imageWithId("img-body");
    const lightboxCalls: AttachmentMetadata[] = [];
    const externalUrlCalls: string[] = [];
    openComposerAttachment({
      attachment: { kind: "image", metadata: image },
      setLightboxMetadata: (metadata) => {
        lightboxCalls.push(metadata);
      },
      openWorkspaceAttachment: () => false,
      openExternalUrl: (url) => {
        externalUrlCalls.push(url);
      },
    });
    expect(lightboxCalls).toEqual([image]);
    expect(externalUrlCalls).toEqual([]);
  });

  it("delegates workspace review attachments to the workspace opener", () => {
    const review = reviewWorkspaceAttachment("Open me.");
    const workspaceCalls: ComposerAttachment[] = [];
    openComposerAttachment({
      attachment: review,
      setLightboxMetadata: () => {
        throw new Error("unexpected lightbox call");
      },
      openWorkspaceAttachment: ({ attachment }) => {
        workspaceCalls.push(attachment);
        return true;
      },
      openExternalUrl: () => {
        throw new Error("unexpected external url call");
      },
    });
    expect(workspaceCalls).toEqual([review]);
  });

  it("opens GitHub item URLs through the external url opener", () => {
    const externalUrlCalls: string[] = [];
    openComposerAttachment({
      attachment: { kind: "github_issue", item: issueItem },
      setLightboxMetadata: () => {
        throw new Error("unexpected lightbox call");
      },
      openWorkspaceAttachment: () => false,
      openExternalUrl: (url) => {
        externalUrlCalls.push(url);
      },
    });
    expect(externalUrlCalls).toEqual([issueItem.url]);
  });

  it("opens plugin resource URLs through the external url opener", () => {
    const externalUrlCalls: string[] = [];
    openComposerAttachment({
      attachment: {
        kind: "plugin_resource",
        pluginId: "linear",
        sourceId: "issues",
        sourceTitle: "Linear issue",
        sourceIcon: "CircleDot",
        item: {
          id: "issue-uuid",
          identifier: "ENG-123",
          title: "Plugin attachments",
          url: "https://linear.app/acme/issue/ENG-123/plugin-attachments",
          text: "Linear issue ENG-123: Plugin attachments",
          resourceType: "issue",
        },
      },
      setLightboxMetadata: () => {
        throw new Error("unexpected lightbox call");
      },
      openWorkspaceAttachment: () => false,
      openExternalUrl: (url) => {
        externalUrlCalls.push(url);
      },
    });
    expect(externalUrlCalls).toEqual(["https://linear.app/acme/issue/ENG-123/plugin-attachments"]);
  });
});

describe("toggleForgeAttachment", () => {
  it("appends a GitHub issue when not already attached", () => {
    const next = toggleForgeAttachment([], issueItem);
    expect(next).toEqual([{ kind: "forge_issue", item: issueItem }]);
  });

  it("appends a GitHub PR when not already attached", () => {
    const next = toggleForgeAttachment([], prItem);
    expect(next).toEqual([{ kind: "forge_change_request", item: prItem }]);
  });

  it("removes an existing GitHub item with the same kind+number", () => {
    const next = toggleForgeAttachment([{ kind: "github_issue", item: issueItem }], issueItem);
    expect(next).toEqual([]);
  });

  it("does not affect other items with different kind or number", () => {
    const start: UserComposerAttachment[] = [
      { kind: "github_issue", item: issueItem },
      { kind: "github_pr", item: prItem },
    ];
    const otherIssue: ForgeSearchItem = { ...issueItem, number: 999 };
    const next = toggleForgeAttachment(start, otherIssue);
    expect(next).toEqual([
      { kind: "github_issue", item: issueItem },
      { kind: "github_pr", item: prItem },
      { kind: "forge_issue", item: otherIssue },
    ]);
  });
});

describe("toggleForgeAttachmentFromPicker", () => {
  it("marks an existing GitHub item as removed when picker toggle removes it", () => {
    const markForgeAttachmentRemoved = vi.fn();
    const attachment: UserComposerAttachment = { kind: "github_pr", item: prItem };

    const next = toggleForgeAttachmentFromPicker({
      current: [attachment],
      item: prItem,
      markForgeAttachmentRemoved,
    });

    expect(next).toEqual([]);
    expect(markForgeAttachmentRemoved).toHaveBeenCalledTimes(1);
    expect(markForgeAttachmentRemoved).toHaveBeenCalledWith(attachment);
  });

  it("does not mark a GitHub item removed when picker toggle adds it", () => {
    const markForgeAttachmentRemoved = vi.fn();

    const next = toggleForgeAttachmentFromPicker({
      current: [],
      item: issueItem,
      markForgeAttachmentRemoved,
    });

    expect(next).toEqual([{ kind: "forge_issue", item: issueItem }]);
    expect(markForgeAttachmentRemoved).not.toHaveBeenCalled();
  });
});

describe("findForgeItemByOption / isAttachmentSelectedForForgeItem", () => {
  it("locates items via their composite kind:number id", () => {
    expect(findForgeItemByOption([issueItem, prItem], "issue:101")).toBe(issueItem);
    expect(findForgeItemByOption([issueItem, prItem], "change_request:202")).toBe(prItem);
    expect(findForgeItemByOption([issueItem], "change_request:404")).toBeUndefined();
  });

  it("recognizes when an attachment list already contains a matching GitHub item", () => {
    const attachments: ComposerAttachment[] = [
      { kind: "image", metadata: imageWithId("img-x") },
      { kind: "github_issue", item: issueItem },
      reviewWorkspaceAttachment("ignored"),
    ];
    expect(isAttachmentSelectedForForgeItem(attachments, issueItem)).toBe(true);
    expect(isAttachmentSelectedForForgeItem(attachments, prItem)).toBe(false);
  });
});

describe("file upload preparation", () => {
  it("waits for file bytes and daemon acknowledgement before returning the attachment", async () => {
    let resolveRead!: (bytes: Uint8Array) => void;
    const read = new Promise<Uint8Array>((resolve) => {
      resolveRead = resolve;
    });
    let acknowledge!: (result: Awaited<ReturnType<ComposerSendClient["uploadFile"]>>) => void;
    const response = new Promise<Awaited<ReturnType<ComposerSendClient["uploadFile"]>>>(
      (resolve) => {
        acknowledge = resolve;
      },
    );
    const sent: string[] = [];
    const upload = uploadFileAttachments({
      client: {
        isRelayed: false,
        uploadFile: async (file) => {
          sent.push(file.fileName);
          expect(file.bytes).toEqual(new Uint8Array([1, 2]));
          return response;
        },
      },
      files: [
        { fileName: "sample.bin", mimeType: "application/octet-stream", readBytes: () => read },
      ],
    });
    let completed = false;
    void upload.then(() => {
      completed = true;
      return undefined;
    });
    expect(sent).toEqual([]);
    resolveRead(new Uint8Array([1, 2]));
    await Promise.resolve();
    expect(sent).toEqual(["sample.bin"]);
    expect(completed).toBe(false);
    const file = {
      type: "uploaded_file" as const,
      id: "file-1",
      fileName: "sample.bin",
      mimeType: "application/octet-stream",
      size: 2,
      path: "/uploads/sample.bin",
    };
    acknowledge({ requestId: "req-1", file, error: null });
    await expect(upload).resolves.toEqual([{ kind: "file", attachment: file }]);
  });

  it.each(["unreadable", "oversized"])(
    "does not upload a batch containing a later %s file",
    async (failure) => {
      let sends = 0;
      await expect(
        uploadFileAttachments({
          client: {
            isRelayed: true,
            uploadFile: async () => {
              sends++;
              throw new Error("unexpected send");
            },
          },
          files: [
            {
              fileName: "valid.bin",
              mimeType: "application/octet-stream",
              readBytes: async () => new Uint8Array([1]),
            },
            {
              fileName: "missing.bin",
              mimeType: "application/octet-stream",
              readBytes: async () => {
                if (failure === "oversized") return new Uint8Array(RELAY_UPLOAD_MAX_BYTES + 1);
                throw new Error("read failed");
              },
            },
          ],
        }),
      ).rejects.toThrow(failure === "unreadable" ? "read failed" : FileUploadTooLargeError);
      expect(sends).toBe(0);
    },
  );

  it("uploads a file over the relay limit when the client is not relayed", async () => {
    const client = createFakeSendClient();

    const uploaded = await uploadFileAttachments({
      client,
      files: [
        {
          fileName: "large.bin",
          mimeType: "application/octet-stream",
          readBytes: async () => new Uint8Array(RELAY_UPLOAD_MAX_BYTES + 1),
        },
      ],
    });

    expect(uploaded).toEqual([
      {
        kind: "file",
        attachment: expect.objectContaining({
          fileName: "large.bin",
          size: RELAY_UPLOAD_MAX_BYTES + 1,
        }),
      },
    ]);
    expect(client.uploadCalls.map((call) => call.bytes.byteLength)).toEqual([
      RELAY_UPLOAD_MAX_BYTES + 1,
    ]);
  });
});
