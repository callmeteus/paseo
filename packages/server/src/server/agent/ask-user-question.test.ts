import { describe, expect, test } from "vitest";

import {
  answersFromPermissionResponse,
  buildAskUserPermissionRequest,
} from "./ask-user-question.js";

const COMMIT_QUESTION = {
  question: "Commit and push to master?",
  header: "commit",
  options: [{ label: "Commit and push" }, { label: "Don't commit" }],
};

describe("ask_user permission mapping", () => {
  test("builds a question card keyed by header with the first prompt as title", () => {
    expect(
      buildAskUserPermissionRequest({
        id: "ask-1",
        provider: "cursor",
        questions: [COMMIT_QUESTION],
      }),
    ).toEqual({
      id: "ask-1",
      provider: "cursor",
      name: "ask_user",
      kind: "question",
      title: "Commit and push to master?",
      description: "Commit and push / Don't commit",
      input: {
        questions: [
          {
            question: "Commit and push to master?",
            header: "commit",
            options: [{ label: "Commit and push" }, { label: "Don't commit" }],
            multiSelect: false,
            allowOther: false,
            allowEmpty: false,
          },
        ],
      },
    });
  });

  test("returns selected answers and treats a deny as cancelled", () => {
    expect(
      answersFromPermissionResponse({
        behavior: "allow",
        updatedInput: { answers: { commit: "Commit and push" } },
      }),
    ).toEqual({ answers: { commit: "Commit and push" }, cancelled: false });
    expect(
      answersFromPermissionResponse({
        behavior: "deny",
        message: "Denied by user",
      }),
    ).toEqual({ answers: {}, cancelled: true });
  });
});
