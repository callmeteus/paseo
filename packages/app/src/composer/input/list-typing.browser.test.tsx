import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { ToastApiProvider } from "@/contexts/toast-api-context";
import { i18n } from "@/i18n/i18next";
import { KeyboardActionDispatcherProvider } from "@/keyboard/keyboard-action-dispatcher-context";
import { MessageInput } from "./input";
import type { TextReplacement } from "../types";

vi.mock("@/components/toast-host", () => ({
  ToastViewport: () => null,
  useToastHost: () => ({
    api: { show: () => () => {}, copied: () => {}, error: () => {} },
    state: { toasts: [] },
  }),
}));

const toastApi = {
  show: () => () => {},
  copied: () => {},
  error: () => {},
};
const initialReplacement: TextReplacement = { kind: "initial", key: "draft:0", text: "" };

function ignoreText(): void {}

function ignoreSubmit(): void {}

function Harness(props: { client: QueryClient; value: string }) {
  return (
    <QueryClientProvider client={props.client}>
      <I18nextProvider i18n={i18n}>
        <ToastApiProvider api={toastApi}>
          <KeyboardActionDispatcherProvider>
            <MessageInput
              value={props.value}
              onChangeText={ignoreText}
              onSubmit={ignoreSubmit}
              attachments={[]}
              cwd="/tmp"
              attachmentMenuItems={[]}
              client={null}
              defaultSendBehavior="queue"
              textReplacement={initialReplacement}
            />
          </KeyboardActionDispatcherProvider>
        </ToastApiProvider>
      </I18nextProvider>
    </QueryClientProvider>
  );
}

const mounted: { root: Root; container: HTMLDivElement }[] = [];

afterEach(() => {
  for (const item of mounted.splice(0)) {
    act(() => item.root.unmount());
    item.container.remove();
  }
});

function setTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  if (!setter) throw new Error("HTML textarea value setter is unavailable");
  setter.call(textarea, value);
}

/**
 * Types one character the way a browser does: the DOM owns the value and the
 * caret first, then the change event reaches React.
 */
function typeCharacter(textarea: HTMLTextAreaElement, character: string): void {
  const start = textarea.selectionStart ?? 0;
  const end = textarea.selectionEnd ?? start;
  setTextareaValue(
    textarea,
    `${textarea.value.slice(0, start)}${character}${textarea.value.slice(end)}`,
  );
  textarea.setSelectionRange(start + 1, start + 1);
  textarea.dispatchEvent(
    new InputEvent("input", { bubbles: true, data: character, inputType: "insertText" }),
  );
}

function mountComposer(value: string): HTMLTextAreaElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => {
    root.render(<Harness client={client} value={value} />);
  });
  const textarea = container.querySelector("textarea");
  if (!textarea) throw new Error("Composer text input did not render a textarea");
  return textarea;
}

describe("composer ordered list typing", () => {
  it("keeps the typed marker and types forward", () => {
    const textarea = mountComposer("3. ");

    act(() => {
      textarea.focus();
      textarea.setSelectionRange(3, 3);
    });

    act(() => {
      for (const character of "Vamos") typeCharacter(textarea, character);
    });

    expect(textarea.value).toBe("3. Vamos");
  });

  it("letters an item that Tab nests and renumbers the items below it", async () => {
    const textarea = mountComposer("1. um\n2. dois\n3. três");
    const caret = "1. um\n2. dois".length;

    act(() => {
      textarea.focus();
      textarea.setSelectionRange(caret, caret);
    });
    await userEvent.keyboard("{Tab}");

    expect(textarea.value).toBe("1. um\n   a. dois\n2. três");
    expect(textarea.selectionStart).toBe(caret + 3);
  });

  it("renumbers the list after a whole item line is deleted", () => {
    const textarea = mountComposer("1. a\n2. b\n3. c");

    act(() => {
      textarea.focus();
      textarea.setSelectionRange(5, 10);
      setTextareaValue(textarea, "1. a\n3. c");
      textarea.setSelectionRange(5, 5);
      textarea.dispatchEvent(
        new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }),
      );
    });

    expect(textarea.value).toBe("1. a\n2. c");
  });
});
