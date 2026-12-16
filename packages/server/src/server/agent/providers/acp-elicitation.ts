/**
 * ACP `session/elicitation` asks the client to render a form. Paseo renders it
 * with the same question card the other providers use, so an ACP agent's MCP
 * prompts reach the user instead of being auto-declined.
 *
 * The card only knows header/options/type. Keep the schema keys and enum values
 * here: the app answers with the labels it showed, and the agent needs the
 * original values back in the elicitation response.
 */

export interface ACPCardQuestion {
  header: string;
  question: string;
  options: Array<{ label: string; description?: string }>;
  multiSelect: boolean;
  allowOther: boolean;
  allowEmpty: boolean;
  type?: "text" | "boolean" | "link" | "fact";
  url?: string;
  placeholder?: string;
  /** Set only when the schema boolean default is exactly true. */
  defaultChecked?: boolean;
  /** Index of the option that matches a string schema default. */
  defaultOptionIndex?: number;
}

/** The MCP call that opened the card is no longer waiting for an answer. */
export const MCP_ELICITATION_EXPIRED = "MCP elicitation expired";

type SchemaType = "string" | "number" | "integer" | "boolean" | "array";

interface ElicitationField {
  key: string;
  header: string;
  type: SchemaType;
  required: boolean;
  /** Enum label -> schema value, for fields the card shows as options. */
  values?: Record<string, string>;
  /** Used when the card leaves the field unanswered. */
  defaultValue?: string | number | boolean;
}

export interface ACPElicitationForm {
  questions: ACPCardQuestion[];
  fields: ElicitationField[];
  urlMode: string | null;
  /** The schema the server sent, kept so a Hub card can inspect its fields. */
  requestedSchema: unknown;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function descriptionOf(property: Record<string, unknown>, fallback: string): string {
  const description = property.description;
  return typeof description === "string" && description.trim().length > 0 ? description : fallback;
}

function enumOptions(property: Record<string, unknown>): Array<{ label: string; value: string }> {
  const values: string[] = [];
  if (Array.isArray(property.enum)) {
    for (const value of property.enum) {
      if (typeof value === "string") values.push(value);
    }
  }
  const oneOf = Array.isArray(property.oneOf) ? property.oneOf : [];
  for (const entry of oneOf) {
    const option = record(entry);
    const value = option?.const ?? option?.enum;
    if (typeof value === "string") values.push(value);
  }
  return [...new Set(values)].map((value) => {
    const option = oneOf
      .map(record)
      .find((entry) => entry && (entry.const === value || entry.enum === value));
    let label = value;
    if (typeof option?.title === "string") label = option.title;
    else if (typeof option?.description === "string") label = option.description;
    return { label, value };
  });
}

function fieldFromProperty(
  key: string,
  raw: unknown,
  required: boolean,
): { question: ACPCardQuestion; field: ElicitationField } | null {
  const property = record(raw);
  if (!property) return null;
  const type = (typeof property.type === "string" ? property.type : "string") as SchemaType;
  const header = typeof property.title === "string" && property.title.trim() ? property.title : key;
  const base = {
    header,
    question: descriptionOf(property, header),
    allowOther: false,
    allowEmpty: !required,
  };

  if (type === "boolean") {
    return {
      question: {
        ...base,
        options: [],
        multiSelect: false,
        type: "boolean",
        allowEmpty: true,
        ...(property.default === true ? { defaultChecked: true } : {}),
      },
      field: { key, header, type, required, defaultValue: property.default === true },
    };
  }

  if (type === "array") {
    const items = record(property.items);
    const options = items ? enumOptions(items) : [];
    return {
      question: {
        ...base,
        options: options.map((option) => ({ label: option.label })),
        multiSelect: true,
      },
      field: {
        key,
        header,
        type,
        required,
        ...(options.length > 0
          ? { values: Object.fromEntries(options.map((option) => [option.label, option.value])) }
          : {}),
      },
    };
  }

  const options = enumOptions(property);
  // Old MCP dialogs ship facts as string fields with a default and no choices.
  // They are not answers to collect: show them as text, not as inputs.
  if (options.length === 0 && typeof property.default === "string") {
    return {
      question: {
        ...base,
        question: `${header}: ${property.default}`,
        options: [],
        multiSelect: false,
        type: "fact",
        allowEmpty: true,
      },
      field: {
        key,
        header,
        type,
        required,
        defaultValue: property.default,
      },
    };
  }
  const defaultValue =
    typeof property.default === "string" || typeof property.default === "number"
      ? property.default
      : undefined;
  const defaultOptionIndex =
    typeof defaultValue === "string"
      ? options.findIndex((option) => option.value === defaultValue)
      : -1;
  return {
    question: {
      ...base,
      options: options.map((option) => {
        const optionRecord = (Array.isArray(property.oneOf) ? property.oneOf : [])
          .map(record)
          .find((entry) => entry && (entry.const === option.value || entry.enum === option.value));
        const description =
          typeof optionRecord?.description === "string" ? optionRecord.description : undefined;
        return description ? { label: option.label, description } : { label: option.label };
      }),
      multiSelect: false,
      type: "text",
      ...(typeof property.placeholder === "string" ? { placeholder: property.placeholder } : {}),
      ...(defaultOptionIndex >= 0 ? { defaultOptionIndex } : {}),
    },
    field: {
      key,
      header,
      type,
      required,
      ...(options.length > 0
        ? { values: Object.fromEntries(options.map((option) => [option.label, option.value])) }
        : {}),
      ...(defaultValue !== undefined ? { defaultValue } : {}),
    },
  };
}

/**
 * Yes/no card for a confirmation whose server form has not arrived yet.
 * Dismiss declines. Submit accepts. The checkbox is not required: the primary
 * button is the decision, and an unchecked box must not block it.
 */
export function confirmationElicitationForm(prompt: string): ACPElicitationForm {
  return {
    questions: [
      {
        header: "confirm",
        question: prompt,
        options: [],
        multiSelect: false,
        allowOther: false,
        allowEmpty: true,
        type: "boolean",
      },
    ],
    fields: [{ key: "confirm", header: "confirm", type: "boolean", required: false }],
    urlMode: null,
    requestedSchema: null,
  };
}

/** Turn an ACP elicitation request into the card's questions and the answer map. */
export function readACPElicitation(params: unknown): ACPElicitationForm | null {
  const request = record(params);
  if (!request) return null;
  const message = typeof request.message === "string" ? request.message.trim() : "";
  if (!message) return null;

  if (request.mode === "url" && typeof request.url === "string" && request.url.length > 0) {
    return {
      questions: [
        {
          header: "Open link",
          question: message,
          options: [],
          multiSelect: false,
          allowOther: false,
          allowEmpty: true,
          type: "link",
          url: request.url,
        },
      ],
      fields: [],
      urlMode: typeof request.elicitationId === "string" ? request.elicitationId : null,
      requestedSchema: null,
    };
  }

  // MCP's `elicitation/create` omits `mode` for form requests; ACP sends it explicitly.
  if (request.mode !== undefined && request.mode !== "form") return null;
  const schema = record(request.requestedSchema);
  const properties = record(schema?.properties);
  const required = Array.isArray(schema?.required)
    ? schema.required.filter((key): key is string => typeof key === "string")
    : [];
  const questions: ACPCardQuestion[] = [];
  const fields: ElicitationField[] = [];
  for (const [key, raw] of Object.entries(properties ?? {})) {
    const parsed = fieldFromProperty(key, raw, required.includes(key));
    if (!parsed) continue;
    questions.push(parsed.question);
    fields.push(parsed.field);
  }
  // The message already carries the fact lines. Don't print the same facts
  // again as read-only questions below the form.
  const visibleQuestions = questions.filter(
    (question) => question.type !== "fact" || !message.includes(question.question),
  );
  if (visibleQuestions.length === 0) {
    // A schema with no interactive fields is a confirmation: render a button.
    visibleQuestions.push({
      header: message,
      question: message,
      options: [],
      multiSelect: false,
      allowOther: false,
      allowEmpty: true,
    });
  }
  return { questions: visibleQuestions, fields, urlMode: null, requestedSchema: schema };
}

/** Map the card's string answers back to the schema values the agent expects. */
export function acpElicitationContent(
  form: ACPElicitationForm,
  answers: unknown,
): Record<string, string | number | boolean | string[]> {
  const raw = record(answers);
  const content: Record<string, string | number | boolean | string[]> = {};
  for (const field of form.fields) {
    const answer = raw?.[field.header];
    if (field.type === "boolean") {
      // An unchecked box is omitted by the card. That is false, including when
      // the schema default is false or absent. Only an explicit true checks it.
      if (answer === "true" || answer === true) content[field.key] = true;
      else if (answer === "false" || answer === false) content[field.key] = false;
      else content[field.key] = field.defaultValue === true;
      continue;
    }
    if (typeof answer === "string" && answer.length > 0) {
      if (field.type === "number" || field.type === "integer") {
        const number = Number(answer);
        if (Number.isFinite(number)) content[field.key] = number;
        continue;
      }
      const values = field.values;
      if (!values) {
        content[field.key] = answer;
        continue;
      }
      const labels = field.type === "array" ? answer.split(", ") : [answer];
      const mapped = labels.map((label) => values[label] ?? label);
      content[field.key] = field.type === "array" ? mapped : (mapped[0] ?? answer);
      continue;
    }
    if (typeof field.defaultValue === "string" || typeof field.defaultValue === "number") {
      content[field.key] = field.defaultValue;
    }
  }
  return content;
}

/** Names the required fields an accept would omit. Null when the content is complete. */
export function missingRequiredElicitation(
  form: ACPElicitationForm,
  content: Record<string, string | number | boolean | string[]>,
): string | null {
  const missing = form.fields
    .filter((field) => field.required && !Object.hasOwn(content, field.key))
    .map((field) => field.header);
  if (missing.length === 0) return null;
  return `Missing required answer: ${missing.join(", ")}`;
}
