import { describe, expect, it } from "vitest";
import { isHarnessSystemNotificationText, stripHarnessSystemNotification } from "./harness-text";

const TASK_FINISHED_DUMP = `<timestamp>Monday, Nov 30, 2026, 4:09 PM (UTC-3)</timestamp>
<system_notification>
The following task has finished. If you were already aware, ignore this notification and do not restate prior responses.

<task>
kind: shell
status: success
task_id: 379793
title: Commit session-hooks changes on develop
tool_call_id: call-8dfbd29c-c5a7-4eeb-aba2-43567d36302d-304
</task>
</system_notification>
<user_query>Briefly inform the user about the task result and perform any follow-up actions (if needed). If there's no follow-ups needed, don't explicitly say that.</user_query>`;

describe("stripHarnessSystemNotification", () => {
  it("drops a Cursor background-task notification", () => {
    expect(stripHarnessSystemNotification(TASK_FINISHED_DUMP)).toBeNull();
    expect(isHarnessSystemNotificationText(TASK_FINISHED_DUMP)).toBe(true);
  });

  it("leaves ordinary chat text alone, including whitespace", () => {
    expect(stripHarnessSystemNotification("hello")).toBe("hello");
    expect(stripHarnessSystemNotification("  keep  ")).toBe("  keep  ");
    expect(isHarnessSystemNotificationText("hello")).toBe(false);
  });

  it("unwraps a real Cursor user turn", () => {
    expect(
      stripHarnessSystemNotification(
        `<timestamp>Monday, Nov 30, 2026, 4:09 PM (UTC-3)</timestamp>\n<user_query>faz deploy</user_query>`,
      ),
    ).toBe("faz deploy");
  });

  it("keeps a reply that follows a dumped notification", () => {
    expect(stripHarnessSystemNotification(`${TASK_FINISHED_DUMP}\n\nCommitted on develop.`)).toBe(
      "Committed on develop.",
    );
  });

  it("hides an incomplete dump while it streams", () => {
    expect(stripHarnessSystemNotification("<timestamp>Monday, Nov 30, 2026")).toBeNull();
    expect(
      stripHarnessSystemNotification("<system_notification>\nThe following task has finished."),
    ).toBeNull();
  });

  it("does not treat prose about the tags as a dump", () => {
    expect(
      stripHarnessSystemNotification("The system_notification XML should not appear in chat."),
    ).toBe("The system_notification XML should not appear in chat.");
  });
});
