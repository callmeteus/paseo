import { describe, expect, it } from "vitest";
import {
  acpElicitationContent,
  missingRequiredElicitation,
  readACPElicitation,
} from "./acp-elicitation";

const GRANT_REQUEST = {
  mode: "form",
  sessionId: "session-1",
  message: "Grant production SSH for 30 minutes?",
  requestedSchema: {
    type: "object",
    properties: {
      confirm: { type: "boolean", title: "Confirm", description: "Grant SSH access" },
      duration: {
        type: "string",
        title: "Duration",
        enum: ["30m", "1h"],
        oneOf: [
          { const: "30m", title: "30 minutes" },
          { const: "1h", title: "1 hour", description: "Longer session" },
        ],
      },
    },
    required: ["confirm", "duration"],
  },
};

describe("readACPElicitation", () => {
  it("maps a form request to cards the question UI can render", () => {
    const form = readACPElicitation(GRANT_REQUEST);
    expect(form?.questions).toEqual([
      {
        header: "Confirm",
        question: "Grant SSH access",
        options: [],
        multiSelect: false,
        allowOther: false,
        allowEmpty: true,
        type: "boolean",
      },
      {
        header: "Duration",
        question: "Duration",
        options: [{ label: "30 minutes" }, { label: "1 hour", description: "Longer session" }],
        multiSelect: false,
        allowOther: false,
        allowEmpty: false,
        type: "text",
      },
    ]);
  });

  it("maps a URL request to a link card", () => {
    const form = readACPElicitation({
      mode: "url",
      sessionId: "session-1",
      message: "Open this page to sign in",
      url: "https://example.com/auth",
      elicitationId: "elicit-1",
    });
    expect(form?.questions[0]).toMatchObject({
      type: "link",
      url: "https://example.com/auth",
    });
    expect(form?.urlMode).toBe("elicit-1");
  });

  it("maps an operator confirmation into checkboxes and a duration choice", () => {
    const form = readACPElicitation({
      mode: "form",
      sessionId: "session-1",
      message: "Executar comando SSH em produção?",
      requestedSchema: {
        type: "object",
        properties: {
          duration: {
            type: "string",
            title: "Tempo",
            description: "Por quanto tempo as próximas ações pulam a confirmação.",
            oneOf: [
              { const: "8h", title: "8 horas" },
              { const: "24h", title: "24 horas" },
            ],
            default: "8h",
          },
          grant_tool: {
            type: "boolean",
            title: "Grant do SSH de produção por 8 horas",
            description: "As próximas ações do SSH de produção não pedem confirmação por 8 horas.",
            default: false,
          },
          grant_any: {
            type: "boolean",
            title: "Auto-accept de qualquer comando por 8 horas",
            description: "Infisical, E7 e o SSH de produção não pedem confirmação por 8 horas.",
            default: false,
          },
        },
        required: ["duration"],
      },
    });
    expect(form?.questions).toEqual([
      expect.objectContaining({
        header: "Tempo",
        type: "text",
        options: [{ label: "8 horas" }, { label: "24 horas" }],
        allowEmpty: false,
      }),
      expect.objectContaining({
        header: "Grant do SSH de produção por 8 horas",
        type: "boolean",
        options: [],
      }),
      expect.objectContaining({
        header: "Auto-accept de qualquer comando por 8 horas",
        type: "boolean",
        options: [],
      }),
    ]);
    expect(form?.questions[0]).toMatchObject({ defaultOptionIndex: 0 });
    expect(form?.questions[1]?.defaultChecked).toBeUndefined();
    expect(form?.questions[2]?.defaultChecked).toBeUndefined();
    expect(acpElicitationContent(form!, {})).toEqual({
      duration: "8h",
      grant_tool: false,
      grant_any: false,
    });
  });

  it("checks a boolean only when the schema default is true", () => {
    const form = readACPElicitation({
      mode: "form",
      sessionId: "session-1",
      message: "Confirm the grant",
      requestedSchema: {
        type: "object",
        properties: {
          grant_tool: { type: "boolean", title: "Grant", default: true },
          grant_any: { type: "boolean", title: "Any", default: false },
          plain: { type: "boolean", title: "Plain" },
        },
      },
    });
    expect(form?.questions.map((question) => question.defaultChecked)).toEqual([
      true,
      undefined,
      undefined,
    ]);
    expect(acpElicitationContent(form!, {})).toEqual({
      grant_tool: true,
      grant_any: false,
      plain: false,
    });
  });

  it("shows detail defaults as text, not as inputs", () => {
    const form = readACPElicitation({
      mode: "form",
      sessionId: "session-1",
      message:
        "Conceder grant prod_ssh\nChat: operator\nAviso: confirme só se este chat é o operador",
      requestedSchema: {
        type: "object",
        properties: {
          v0: { type: "string", title: "Chat", default: "operator" },
          v1: {
            type: "string",
            title: "Aviso",
            default: "confirme só se este chat é o operador",
          },
        },
      },
    });
    // The facts are already in the message, so they are not repeated as fields.
    expect(form?.questions).not.toContainEqual(
      expect.objectContaining({ type: "fact", question: "Chat: operator" }),
    );
    expect(form?.questions).toHaveLength(1);
  });

  it("rejects a request with no message", () => {
    expect(readACPElicitation({ mode: "form", sessionId: "s" })).toBeNull();
  });
});

describe("acpElicitationContent", () => {
  it("turns the card's labels back into schema values", () => {
    const form = readACPElicitation(GRANT_REQUEST);
    expect(form).not.toBeNull();
    expect(acpElicitationContent(form!, { Confirm: "true", Duration: "1 hour" })).toEqual({
      confirm: true,
      duration: "1h",
    });
  });

  it("keeps an unchecked box as false and ignores untouched optional fields", () => {
    const form = readACPElicitation(GRANT_REQUEST);
    expect(acpElicitationContent(form!, {})).toEqual({ confirm: false });
    expect(missingRequiredElicitation(form!, acpElicitationContent(form!, {}))).toBe(
      "Missing required answer: Duration",
    );
  });
});
