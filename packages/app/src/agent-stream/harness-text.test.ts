import { describe, expect, it } from "vitest";
import type { StreamItem } from "@/types/stream";
import { presentStreamItem, presentStreamItems } from "./harness-text";

const timestamp = new Date("2026-11-30T19:09:00.000Z");

const DUMP = `<timestamp>Monday, Nov 30, 2026, 4:09 PM (UTC-3)</timestamp>
<system_notification>
The following task has finished. If you were already aware, ignore this notification and do not restate prior responses.

<task>
kind: shell
status: success
title: Commit session-hooks changes on develop
</task>
</system_notification>
<user_query>Briefly inform the user about the task result and perform any follow-up actions (if needed). If there's no follow-ups needed, don't explicitly say that.</user_query>`;

function userMessage(text: string): Extract<StreamItem, { kind: "user_message" }> {
  return { kind: "user_message", id: "user-1", text, timestamp };
}

function assistantMessage(text: string): Extract<StreamItem, { kind: "assistant_message" }> {
  return { kind: "assistant_message", id: "asst-1", text, timestamp };
}

describe("presentStreamItems", () => {
  it("drops a Cursor task-finished notification from the transcript", () => {
    expect(presentStreamItem(userMessage(DUMP))).toBeNull();
    expect(presentStreamItems([userMessage(DUMP), assistantMessage("ok")])).toEqual([
      assistantMessage("ok"),
    ]);
  });

  it("unwraps a Cursor-wrapped user turn and keeps ordinary text", () => {
    const wrapped = userMessage(
      `<timestamp>Monday, Nov 30, 2026, 4:09 PM (UTC-3)</timestamp>\n<user_query>faz deploy</user_query>`,
    );
    expect(presentStreamItem(wrapped)).toEqual({ ...wrapped, text: "faz deploy" });
    const hello = userMessage("hello");
    expect(presentStreamItem(hello)).toBe(hello);
  });
});
