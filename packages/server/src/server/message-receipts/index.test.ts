import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { SYSTEM_ERROR_PREFIX } from "@getpaseo/protocol/provider-error";
import { failedTurnReceiptShouldRedrive, MessageReceipts } from "./index.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});
async function fixture() {
  const directory = await mkdtemp(path.join(tmpdir(), "agent-requests-"));
  directories.push(directory);
  return { directory, requests: new MessageReceipts(directory) };
}

test("message retries survive reconstruction without submitting twice", async () => {
  const { requests, directory } = await fixture();
  let deliveries = 0;
  const input = {
    agentId: "agent",
    messageId: "arrival",
    request: { text: "hello" },
    send: async (beforeDispatch: () => Promise<void>) => {
      await beforeDispatch();
      deliveries++;
    },
  };
  await Promise.all([requests.send(input), requests.send(input)]);
  await new MessageReceipts(directory).send(input);
  expect(deliveries).toBe(1);
  await requests.send({ ...input, agentId: "another" });
  expect(deliveries).toBe(2);
});

test("ambiguous provider delivery is never blindly replayed after restart", async () => {
  const { requests, directory } = await fixture();
  let deliveries = 0;
  const input = {
    agentId: "agent",
    messageId: "arrival",
    request: {},
    send: async (beforeDispatch: () => Promise<void>) => {
      await beforeDispatch();
      deliveries++;
      throw new Error("connection lost");
    },
  };
  await expect(requests.send(input)).rejects.toThrow("connection lost");
  await expect(new MessageReceipts(directory).send(input)).rejects.toThrow(
    "agent_request_outcome_unknown",
  );
  expect(deliveries).toBe(1);
});

test("a pending receipt already in the timeline is completed without a second delivery", async () => {
  const { requests, directory } = await fixture();
  let deliveries = 0;
  const input = {
    agentId: "agent",
    messageId: "arrival",
    request: {},
    send: async (beforeDispatch: () => Promise<void>) => {
      await beforeDispatch();
      deliveries++;
      throw new Error("connection lost");
    },
  };
  await expect(requests.send(input)).rejects.toThrow("connection lost");
  await expect(new MessageReceipts(directory, () => true).send(input)).resolves.toBeUndefined();
  expect(deliveries).toBe(1);
  // The completed receipt keeps later retries idempotent.
  await expect(new MessageReceipts(directory, () => false).send(input)).resolves.toBeUndefined();
  expect(deliveries).toBe(1);
});

test("a completed receipt redrives the prompt that ended in a system error", async () => {
  const { requests, directory } = await fixture();
  let deliveries = 0;
  const input = {
    agentId: "agent",
    messageId: "arrival",
    request: { text: "hello" },
    send: async (beforeDispatch: () => Promise<void>) => {
      await beforeDispatch();
      deliveries++;
    },
  };
  await requests.send(input);
  expect(deliveries).toBe(1);

  const redrive = new MessageReceipts(
    directory,
    () => true,
    () => true,
  );
  await redrive.send(input);
  expect(deliveries).toBe(2);
  await redrive.send(input);
  expect(deliveries).toBe(3);
});

test("a completed receipt stays idempotent when the failed turn is not being retried", async () => {
  const { requests, directory } = await fixture();
  let deliveries = 0;
  const input = {
    agentId: "agent",
    messageId: "arrival",
    request: { text: "hello" },
    send: async (beforeDispatch: () => Promise<void>) => {
      await beforeDispatch();
      deliveries++;
    },
  };
  await requests.send(input);
  await new MessageReceipts(
    directory,
    () => true,
    () => false,
  ).send(input);
  expect(deliveries).toBe(1);
});

test("failedTurnReceiptShouldRedrive only matches the latest prompt that ended in a system error", () => {
  const error = `${SYSTEM_ERROR_PREFIX} acp stopped responding after 600000ms without activity`;
  const rows = [
    { item: { type: "user_message", clientMessageId: "prompt-1", text: "sobe a PR" } },
    { item: { type: "assistant_message", text: "A PR 40 entrou na master." } },
    { item: { type: "assistant_message", text: error } },
  ];
  expect(failedTurnReceiptShouldRedrive(rows, "prompt-1")).toBe(true);
  expect(
    failedTurnReceiptShouldRedrive(
      [
        ...rows,
        { item: { type: "user_message", clientMessageId: "prompt-2", text: "de novo" } },
        { item: { type: "assistant_message", text: "feito" } },
      ],
      "prompt-1",
    ),
  ).toBe(false);
  expect(
    failedTurnReceiptShouldRedrive(
      [
        { item: { type: "user_message", clientMessageId: "prompt-1", text: "sobe a PR" } },
        { item: { type: "assistant_message", text: "feito" } },
      ],
      "prompt-1",
    ),
  ).toBe(false);
});

test("a send that fails before beforeDispatch can be retried with the same message", async () => {
  const { requests, directory } = await fixture();
  let available = false;
  let sends = 0;
  const input = {
    agentId: "agent",
    messageId: "message",
    request: {},
    send: async (beforeDispatch: () => Promise<void>) => {
      if (!available) throw new Error("mode change failed");
      await beforeDispatch();
      sends++;
    },
  };
  await expect(requests.send(input)).rejects.toThrow("mode change failed");
  available = true;
  await new MessageReceipts(directory).send(input);
  available = false;
  await requests.send(input);
  expect(sends).toBe(1);
});
