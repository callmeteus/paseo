import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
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

// The Unistyles test double reports no breakpoint, so a phone's compact layout is set here.
vi.mock("@/constants/layout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/constants/layout")>()),
  useIsCompactFormFactor: () => true,
}));

const toastApi = {
  show: () => () => {},
  copied: () => {},
  error: () => {},
};
const initialReplacement: TextReplacement = { kind: "initial", key: "draft:0", text: "" };
const SHORT_SUGGESTION = "Abre a branch";
const LONG_SUGGESTION =
  "Abre a branch no e7 com as três correções e os testes que faltam para o alerta do Redis";

function ignoreText(): void {}

function ignoreSubmit(): void {}

const mounted: { root: Root; container: HTMLDivElement }[] = [];

afterEach(() => {
  for (const item of mounted.splice(0)) {
    act(() => item.root.unmount());
    item.container.remove();
  }
});

function mountComposer(suggestion: string, onAccept: () => void) {
  const container = document.createElement("div");
  container.style.width = "360px";
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={i18n}>
          <ToastApiProvider api={toastApi}>
            <KeyboardActionDispatcherProvider>
              <MessageInput
                value=""
                onChangeText={ignoreText}
                onSubmit={ignoreSubmit}
                attachments={[]}
                cwd="/tmp"
                attachmentMenuItems={[]}
                client={null}
                defaultSendBehavior="queue"
                textReplacement={initialReplacement}
                suggestedText={suggestion}
                onAcceptSuggestedText={onAccept}
              />
            </KeyboardActionDispatcherProvider>
          </ToastApiProvider>
        </I18nextProvider>
      </QueryClientProvider>,
    );
  });
  const textarea = container.querySelector("textarea");
  if (!textarea) throw new Error("Composer text input did not render a textarea");
  return { container, textarea };
}

function acceptButton(container: HTMLElement): HTMLElement | null {
  return container.querySelector('[data-testid="composer-accept-suggestion"]');
}

function lineOf(textarea: HTMLTextAreaElement, button: HTMLElement): number {
  const style = window.getComputedStyle(textarea);
  const contentTop = textarea.getBoundingClientRect().top + parseFloat(style.paddingTop);
  const box = button.getBoundingClientRect();
  // `normal` line height is about 1.2 times the font size.
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
  return Math.floor((box.top + box.height / 2 - contentTop) / lineHeight);
}

/** Where a one-line placeholder's text ends, measured on its own with the textarea's font. */
function placeholderEndX(textarea: HTMLTextAreaElement): number {
  const style = window.getComputedStyle(textarea);
  const context = document.createElement("canvas").getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return (
    textarea.getBoundingClientRect().left +
    parseFloat(style.paddingLeft) +
    context.measureText(textarea.placeholder).width
  );
}

describe("accepting the suggested message on a phone", () => {
  beforeEach(async () => {
    await page.viewport(390, 844);
  });

  it("puts the button after the last word of the suggestion", async () => {
    const short = mountComposer(SHORT_SUGGESTION, () => {});
    await vi.waitFor(() => expect(acceptButton(short.container)).not.toBeNull());
    const shortButton = acceptButton(short.container)!;
    expect(lineOf(short.textarea, shortButton)).toBe(0);
    // Right after the last word, not pinned to the field's trailing edge.
    const box = shortButton.getBoundingClientRect();
    const buttonCenterX = box.left + box.width / 2;
    const textEndX = placeholderEndX(short.textarea);
    expect(buttonCenterX).toBeGreaterThan(textEndX);
    expect(buttonCenterX).toBeLessThan(textEndX + 24);

    const long = mountComposer(LONG_SUGGESTION, () => {});
    await vi.waitFor(() => expect(acceptButton(long.container)).not.toBeNull());
    expect(lineOf(long.textarea, acceptButton(long.container)!)).toBeGreaterThan(0);
  });

  it("fills the input like Tab, keeps the keyboard's focus, and goes away", async () => {
    const onAccept = vi.fn();
    const { container, textarea } = mountComposer(SHORT_SUGGESTION, onAccept);
    act(() => textarea.focus());
    await vi.waitFor(() => expect(acceptButton(container)).not.toBeNull());

    await userEvent.click(acceptButton(container)!);

    expect(textarea.value).toBe(SHORT_SUGGESTION);
    expect(onAccept).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(textarea);
    expect(acceptButton(container)).toBeNull();
  });

  it("still accepts the suggestion with Tab", async () => {
    const onAccept = vi.fn();
    const { textarea } = mountComposer(SHORT_SUGGESTION, onAccept);
    act(() => textarea.focus());

    await userEvent.keyboard("{Tab}");

    expect(textarea.value).toBe(SHORT_SUGGESTION);
    expect(onAccept).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(textarea);
  });

  it("hides once the user starts typing", async () => {
    const { container, textarea } = mountComposer(SHORT_SUGGESTION, () => {});
    await vi.waitFor(() => expect(acceptButton(container)).not.toBeNull());

    act(() => textarea.focus());
    await userEvent.keyboard("o");

    expect(textarea.value).toBe("o");
    expect(acceptButton(container)).toBeNull();
  });
});
