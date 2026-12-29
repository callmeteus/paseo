import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { Logger } from "pino";
import type { AgentQueuedMessage } from "@getpaseo/protocol/messages";
import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import { MessageQueueStore } from "./message-queue-store.js";

const homes: string[] = [];
const logger = { warn: () => undefined } as unknown as Logger;

async function createStore(): Promise<{ home: string; store: MessageQueueStore }> {
  const home = await createTempDir("paseo-message-queue-", { cleanup: "manual" });
  homes.push(home);
  return { home, store: new MessageQueueStore({ paseoHome: home, logger }) };
}

function queuedMessage(id: string): AgentQueuedMessage {
  return {
    id,
    text: `message ${id}`,
    attachments: [{ kind: "quote", text: "quoted" }],
    images: [{ id: `image-${id}`, mimeType: "image/png", data: "aGVsbG8=" }],
  };
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => removeTempDir(home)));
});

describe("MessageQueueStore", () => {
  test("persists a queue and reads it back", async () => {
    const { home, store } = await createStore();

    await expect(
      store.set("agent-1", [queuedMessage("one"), queuedMessage("two")]),
    ).resolves.toEqual([queuedMessage("one"), queuedMessage("two")]);
    await expect(
      new MessageQueueStore({ paseoHome: home, logger }).get("agent-1"),
    ).resolves.toEqual([queuedMessage("one"), queuedMessage("two")]);
  });

  test("lists every persisted queue", async () => {
    const { store } = await createStore();
    await store.set("agent-1", [queuedMessage("one")]);
    await store.set("agent-2", [queuedMessage("two")]);

    await expect(store.list()).resolves.toEqual({
      "agent-1": [queuedMessage("one")],
      "agent-2": [queuedMessage("two")],
    });
  });

  test("clears an agent queue when the list is empty", async () => {
    const { store } = await createStore();
    await store.set("agent-1", [queuedMessage("one")]);

    await expect(store.set("agent-1", [])).resolves.toEqual([]);
    await expect(store.get("agent-1")).resolves.toEqual([]);
    await expect(store.list()).resolves.toEqual({});
  });

  test("removes an accepted message id and keeps the remaining queue", async () => {
    const { store } = await createStore();
    await store.set("agent-1", [queuedMessage("one"), queuedMessage("two")]);

    await expect(store.remove("agent-1", ["one"])).resolves.toEqual([queuedMessage("two")]);
    await expect(store.get("agent-1")).resolves.toEqual([queuedMessage("two")]);
  });

  test("serializes an accepted-message removal behind a concurrent queue write", async () => {
    const { store } = await createStore();

    const write = store.set("agent-1", [queuedMessage("one"), queuedMessage("two")]);
    const remove = store.remove("agent-1", ["one"]);
    await Promise.all([write, remove]);

    await expect(store.get("agent-1")).resolves.toEqual([queuedMessage("two")]);
  });

  test("notifies subscribers when a queue is written and cleared", async () => {
    const { store } = await createStore();
    const changes: Array<{ agentId: string; items: unknown[] }> = [];
    const unsubscribe = store.subscribe((change) => changes.push(change));

    await store.set("agent-1", [queuedMessage("one")]);
    await store.set("agent-1", []);
    unsubscribe();
    await store.set("agent-1", [queuedMessage("two")]);

    expect(changes).toEqual([
      { agentId: "agent-1", items: [queuedMessage("one")] },
      { agentId: "agent-1", items: [] },
    ]);
  });

  test("keeps notifying other subscribers when one listener throws", async () => {
    const { store } = await createStore();
    const received: string[] = [];
    store.subscribe(() => {
      throw new Error("bad listener");
    });
    store.subscribe((change) => received.push(change.agentId));

    await store.set("agent-1", [queuedMessage("one")]);

    expect(received).toEqual(["agent-1"]);
  });

  test("ignores invalid files instead of dropping every queue", async () => {
    const { home, store } = await createStore();
    await store.set("agent-1", [queuedMessage("one")]);
    await writeFile(join(home, "message-queues", "broken.json"), "{ not json", "utf8");

    await expect(store.list()).resolves.toEqual({ "agent-1": [queuedMessage("one")] });
  });
});
