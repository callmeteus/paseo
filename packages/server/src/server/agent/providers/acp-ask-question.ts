import type { ACPCardQuestion, ACPElicitationForm } from "./acp-elicitation.js";

export interface CursorAskQuestionOption {
  id: string;
  label: string;
}

export interface CursorAskQuestionItem {
  id: string;
  prompt: string;
  options: CursorAskQuestionOption[];
  allowMultiple: boolean;
}

export interface CursorAskQuestionRequest {
  title: string;
  questions: CursorAskQuestionItem[];
  form: ACPElicitationForm;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readCursorOption(value: unknown): CursorAskQuestionOption | null {
  const option = record(value);
  if (!option || typeof option.id !== "string" || typeof option.label !== "string") {
    return null;
  }
  const id = option.id.trim();
  const label = option.label.trim();
  if (!id || !label) return null;
  return { id, label };
}

function readCursorQuestion(value: unknown): {
  item: CursorAskQuestionItem;
  card: ACPCardQuestion;
  field: ACPElicitationForm["fields"][number];
} | null {
  const question = record(value);
  if (!question || typeof question.id !== "string" || typeof question.prompt !== "string") {
    return null;
  }
  const id = question.id.trim();
  const prompt = question.prompt.trim();
  if (!id || !prompt || !Array.isArray(question.options)) return null;
  const options: CursorAskQuestionOption[] = [];
  for (const raw of question.options) {
    const option = readCursorOption(raw);
    if (!option) return null;
    options.push(option);
  }
  const allowMultiple = question.allowMultiple === true;
  const values = Object.fromEntries(options.map((option) => [option.label, option.id]));
  return {
    item: { id, prompt, options, allowMultiple },
    card: {
      header: id,
      question: prompt,
      options: options.map((option) => ({ label: option.label })),
      multiSelect: allowMultiple,
      allowOther: false,
      allowEmpty: false,
    },
    field: {
      key: id,
      header: id,
      type: allowMultiple ? "array" : "string",
      required: true,
      ...(options.length > 0 ? { values } : {}),
    },
  };
}

export function isCursorAskQuestionMethod(method: string): boolean {
  const name = method.toLowerCase();
  return name === "cursor/ask_question" || name.endsWith("/ask_question");
}

export function readCursorAskQuestion(params: unknown): CursorAskQuestionRequest | null {
  const request = record(params);
  if (!request || !Array.isArray(request.questions)) return null;
  const questions: CursorAskQuestionItem[] = [];
  const cardQuestions: ACPCardQuestion[] = [];
  const fields: ACPElicitationForm["fields"] = [];
  for (const raw of request.questions) {
    const parsed = readCursorQuestion(raw);
    if (!parsed) return null;
    questions.push(parsed.item);
    cardQuestions.push(parsed.card);
    fields.push(parsed.field);
  }
  const first = questions[0];
  if (!first) return null;
  const title =
    typeof request.title === "string" && request.title.trim().length > 0
      ? request.title.trim()
      : first.prompt;
  return {
    title,
    questions,
    form: { questions: cardQuestions, fields, urlMode: null, requestedSchema: null },
  };
}

function selectedOptionIds(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string" && item.length > 0);
  }
  if (typeof value === "string" && value.length > 0) return [value];
  return [];
}

export function cursorAskQuestionOutcome(
  result: Record<string, unknown>,
  questions: CursorAskQuestionItem[],
): Record<string, unknown> {
  if (result.action !== "accept") {
    return { outcome: "cancelled" };
  }
  const content = record(result.content) ?? {};
  return {
    outcome: "answered",
    answers: questions.map((question) => ({
      questionId: question.id,
      selectedOptionIds: selectedOptionIds(content[question.id]),
    })),
  };
}
