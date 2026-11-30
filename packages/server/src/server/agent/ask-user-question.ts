import type {
  AgentPermissionRequest,
  AgentPermissionResponse,
  AgentProvider,
} from "./agent-sdk-types.js";

export interface AskUserQuestionOption {
  label: string;
  description?: string;
}

export interface AskUserQuestionItem {
  question: string;
  header: string;
  options: AskUserQuestionOption[];
  multiSelect?: boolean;
  allowOther?: boolean;
  allowEmpty?: boolean;
}

export interface AskUserQuestionInput {
  title?: string;
  questions: AskUserQuestionItem[];
}

export interface AskUserQuestionResult {
  answers: Record<string, string>;
  cancelled: boolean;
}

export function buildAskUserPermissionRequest(input: {
  id: string;
  provider: AgentProvider;
  title?: string;
  questions: AskUserQuestionItem[];
}): AgentPermissionRequest {
  const first = input.questions[0];
  const title = input.title?.trim() || first?.question || "Question";
  const labels =
    first?.options.map((option) => option.label).filter((label) => label.length > 0) ?? [];
  return {
    id: input.id,
    provider: input.provider,
    name: "ask_user",
    kind: "question",
    title,
    ...(labels.length > 0 ? { description: labels.join(" / ") } : {}),
    input: {
      questions: input.questions.map((question) => ({
        question: question.question,
        header: question.header,
        options: question.options,
        multiSelect: question.multiSelect === true,
        allowOther: question.allowOther === true,
        allowEmpty: question.allowEmpty === true,
      })),
    },
  };
}

export function answersFromPermissionResponse(
  response: AgentPermissionResponse,
): AskUserQuestionResult {
  if (response.behavior !== "allow") {
    return { answers: {}, cancelled: true };
  }
  const raw = response.updatedInput?.answers;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { answers: {}, cancelled: false };
  }
  const answers: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") {
      answers[key] = value;
    }
  }
  return { answers, cancelled: false };
}
