import { describe, expect, test } from "vitest";

import { acpElicitationContent } from "./acp-elicitation.js";
import {
  cursorAskQuestionOutcome,
  isCursorAskQuestionMethod,
  readCursorAskQuestion,
} from "./acp-ask-question.js";

const COMMIT_PARAMS = {
  toolCallId: "call_1",
  title: "Need confirmation",
  questions: [
    {
      id: "commit",
      prompt: "Commit and push to master?",
      options: [
        { id: "sim", label: "Commit and push" },
        { id: "nao", label: "Don't commit" },
      ],
    },
  ],
};

describe("cursor/ask_question", () => {
  test("recognizes Cursor's extension method names", () => {
    expect(isCursorAskQuestionMethod("cursor/ask_question")).toBe(true);
    expect(isCursorAskQuestionMethod("Cursor/Ask_Question")).toBe(true);
    expect(isCursorAskQuestionMethod("session/elicitation")).toBe(false);
  });

  test("maps option labels back to Cursor option ids", () => {
    const parsed = readCursorAskQuestion(COMMIT_PARAMS);
    expect(parsed?.title).toBe("Need confirmation");
    expect(parsed?.form.questions).toEqual([
      expect.objectContaining({
        header: "commit",
        question: "Commit and push to master?",
        multiSelect: false,
      }),
    ]);
    const content = acpElicitationContent(parsed!.form, {
      commit: "Commit and push",
    });
    expect(cursorAskQuestionOutcome({ action: "accept", content }, parsed!.questions)).toEqual({
      outcome: "answered",
      answers: [{ questionId: "commit", selectedOptionIds: ["sim"] }],
    });
  });

  test("treats a declined card as cancelled", () => {
    const parsed = readCursorAskQuestion(COMMIT_PARAMS);
    expect(cursorAskQuestionOutcome({ action: "decline" }, parsed!.questions)).toEqual({
      outcome: "cancelled",
    });
  });
});
