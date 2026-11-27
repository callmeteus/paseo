import { describe, expect, it } from "vitest";
import {
  areaText,
  ascendSelection,
  createElementSelectorController,
  describeSelectorElement,
  descendSelection,
  dragRect,
  firstSelectorClass,
  rectContainsRect,
  rectsIntersect,
  smallestContainingElement,
  type BrowserElementSelection,
  type ElementSelectorOutcome,
  type ElementSelectorRuntime,
  type ElementSelectorWebview,
  type SelectorElementLike,
  type SelectorRect,
} from "./element-selector.electron";

function selectorHarness() {
  let installed: ((state: "installed" | "loading" | "unavailable") => void) | undefined;
  let result: ((selection: BrowserElementSelection | null) => void) | undefined;
  let timeout: (() => void) | undefined;
  const cleared: string[] = [];
  const destroyed: string[] = [];
  const stopped: string[] = [];
  const cancelledTimeouts: number[] = [];
  const runtime: ElementSelectorRuntime = {
    token: () => "session-1",
    install: () =>
      new Promise((resolve) => {
        installed = resolve;
      }),
    watch: (_webview, token, onResult) => {
      result = onResult;
      return () => stopped.push(token);
    },
    clear: (_webview, token) => cleared.push(token),
    destroy: (_webview, token) => destroyed.push(token),
    timeout: (callback) => {
      timeout = callback;
      return 7;
    },
    cancelTimeout: (id) => cancelledTimeouts.push(id),
  };
  const webview = { isConnected: true, isLoading: () => false } as ElementSelectorWebview;
  return {
    runtime,
    webview,
    cleared,
    destroyed,
    stopped,
    cancelledTimeouts,
    install: (state: "installed" | "loading" | "unavailable") => installed?.(state),
    select: (selection: BrowserElementSelection | null) => result?.(selection),
    expire: () => timeout?.(),
  };
}

async function settleInstallation(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("element selector owner", () => {
  it("owns installation through selected completion", async () => {
    const harness = selectorHarness();
    const outcomes: ElementSelectorOutcome[] = [];
    const controller = createElementSelectorController(harness.runtime);

    expect(
      controller.start({
        webview: harness.webview,
        mode: "annotate",
        onFinish: (outcome) => outcomes.push(outcome),
      }),
    ).toBe("started");
    harness.install("installed");
    await settleInstallation();
    const selection: BrowserElementSelection = {
      url: "https://example.test/form",
      selector: "#submit",
      tag: "button",
      text: "Submit",
      outerHTML: '<button id="submit">Submit</button>',
      computedStyles: {},
      boundingRect: { x: 10, y: 20, width: 80, height: 30 },
      reactSource: null,
      parentChain: ["form"],
      children: [],
    };
    harness.select(selection);

    expect(outcomes).toEqual([
      {
        type: "selected",
        mode: "annotate",
        selection,
      },
    ]);
    expect(harness.stopped).toEqual(["session-1"]);
    expect(harness.cancelledTimeouts).toEqual([7]);
  });

  it("cleans up a cancelled session even when guest installation finishes late", async () => {
    const harness = selectorHarness();
    const outcomes: ElementSelectorOutcome[] = [];
    const controller = createElementSelectorController(harness.runtime);

    controller.start({
      webview: harness.webview,
      mode: "screenshot",
      onFinish: (outcome) => outcomes.push(outcome),
    });
    controller.cancel();
    harness.install("installed");
    await settleInstallation();

    expect(outcomes).toEqual([{ type: "cancelled" }]);
    expect(harness.cleared).toEqual(["session-1"]);
    expect(harness.destroyed).toEqual(["session-1"]);
  });

  it("destroys the guest session when selection times out", () => {
    const harness = selectorHarness();
    const outcomes: ElementSelectorOutcome[] = [];
    const controller = createElementSelectorController(harness.runtime);

    controller.start({
      webview: harness.webview,
      mode: "annotate",
      onFinish: (outcome) => outcomes.push(outcome),
    });
    harness.expire();

    expect(outcomes).toEqual([{ type: "failed", reason: "timeout" }]);
    expect(harness.destroyed).toEqual(["session-1"]);
  });
});

function selectorNode(
  tagName: string,
  rect: SelectorRect,
  options: Partial<SelectorElementLike> = {},
): SelectorElementLike {
  return {
    tagName,
    id: "",
    className: "",
    innerText: "",
    outerHTML: "",
    attributes: [],
    parentElement: null,
    firstElementChild: null,
    previousElementSibling: null,
    children: [],
    getBoundingClientRect: () => rect,
    ...options,
  };
}

function selectorTree() {
  const body = selectorNode("body", { x: 0, y: 0, width: 800, height: 600 });
  const main = selectorNode(
    "main",
    { x: 0, y: 0, width: 800, height: 600 },
    { parentElement: body },
  );
  const section = selectorNode(
    "section",
    { x: 10, y: 10, width: 300, height: 300 },
    {
      parentElement: main,
      className: "card highlighted",
      attributes: [{ name: "data-test", value: "area" }],
      outerHTML: '<section class="card highlighted" data-test="area">...</section>',
    },
  );
  const heading = selectorNode(
    "h2",
    { x: 20, y: 20, width: 200, height: 40 },
    {
      parentElement: section,
      className: "e7-auth-heading",
      innerText: "Sign in",
    },
  );
  const paragraph = selectorNode(
    "p",
    { x: 20, y: 80, width: 200, height: 60 },
    {
      parentElement: section,
      previousElementSibling: heading,
      innerText: "Welcome back",
    },
  );
  section.children = [heading, paragraph];
  section.firstElementChild = heading;
  main.children = [section];
  main.firstElementChild = section;
  body.children = [main];
  body.firstElementChild = main;
  return { body, main, section, heading, paragraph };
}

describe("browser selector area", () => {
  it("reports a dragged area with the smallest containing element and intersecting text", () => {
    const { body, main, section, heading, paragraph } = selectorTree();
    const rect = dragRect(180, 160, 30, 40);
    expect(rect).toEqual({ x: 30, y: 40, width: 150, height: 120 });

    const container = smallestContainingElement(
      [
        [heading, section, main, body],
        [paragraph, section, main, body],
        [section, main, body],
      ],
      rect,
    );
    expect(container).toBe(section);

    const text = areaText(
      [
        { tagName: "H2", text: "  Sign\n in  ", rect: heading.getBoundingClientRect() },
        { tagName: "P", text: "Welcome back", rect: paragraph.getBoundingClientRect() },
        { tagName: "SCRIPT", text: "ignored", rect: heading.getBoundingClientRect() },
        { tagName: "P", text: "outside", rect: { x: 500, y: 500, width: 20, height: 20 } },
      ],
      rect,
      500,
    );
    expect(text).toBe("Sign in\nWelcome back");

    const selection = describeSelectorElement({
      element: container ?? body,
      rect,
      text,
      computedStyles: { display: "grid" },
      reactSource: null,
      url: "https://example.test/form",
      area: true,
    });
    expect(selection).toEqual({
      tag: "section",
      text: "Sign in\nWelcome back",
      selector: "body > main > section",
      attributes: { "data-test": "area" },
      url: "https://example.test/form",
      outerHTML: '<section class="card highlighted" data-test="area">...</section>',
      computedStyles: { display: "grid" },
      reactSource: null,
      boundingRect: { x: 30, y: 40, width: 150, height: 120 },
      parentChain: ["main", "body"],
      children: ["h2", "p"],
      area: true,
    });
  });

  it("keeps a plain element click free of the area flag", () => {
    const { heading } = selectorTree();
    const selection = describeSelectorElement({
      element: heading,
      rect: heading.getBoundingClientRect(),
      text: heading.innerText,
      computedStyles: {},
      reactSource: null,
      url: "https://example.test/form",
    });
    expect(selection).toEqual({
      tag: "h2",
      text: "Sign in",
      selector: "body > main > section > h2",
      attributes: {},
      url: "https://example.test/form",
      outerHTML: "",
      computedStyles: {},
      reactSource: null,
      boundingRect: { x: 20, y: 20, width: 200, height: 40 },
      parentChain: ["section.card.highlighted", "main", "body"],
      children: [],
    });
    expect("area" in selection).toBe(false);
  });

  it("normalizes drags, full containment, and intersection", () => {
    expect(dragRect(200, 180, 40, 30)).toEqual({ x: 40, y: 30, width: 160, height: 150 });
    const outer: SelectorRect = { x: 10, y: 10, width: 100, height: 100 };
    expect(rectContainsRect(outer, { x: 20, y: 20, width: 50, height: 50 })).toBe(true);
    expect(rectContainsRect(outer, { x: 90, y: 20, width: 50, height: 50 })).toBe(false);
    expect(rectsIntersect(outer, { x: 90, y: 90, width: 50, height: 50 })).toBe(true);
    expect(rectsIntersect(outer, { x: 200, y: 200, width: 10, height: 10 })).toBe(false);
  });

  it("uses the first visible class for the hover label", () => {
    expect(firstSelectorClass(["__paseo-hover", " e7-auth-heading ", "other"])).toBe(
      "e7-auth-heading",
    );
    expect(firstSelectorClass(["__paseo-hover-label"])).toBe("");
  });

  it("truncates area text to the contract limit", () => {
    const text = areaText(
      [{ tagName: "P", text: "x".repeat(600), rect: { x: 0, y: 0, width: 10, height: 10 } }],
      { x: 0, y: 0, width: 10, height: 10 },
      500,
    );
    expect(text).toBe("x".repeat(500));
  });
});

describe("browser selector arrow adjustment", () => {
  it("walks up to the parent and back down to the child it came from", () => {
    const { main, section, heading } = selectorTree();

    const up = ascendSelection(heading, []);
    expect(up.current).toBe(section);
    expect(up.trail).toEqual([heading]);

    const higher = ascendSelection(up.current, up.trail);
    expect(higher.current).toBe(main);
    expect(higher.trail).toEqual([heading, section]);

    const down = descendSelection(higher.current, higher.trail);
    expect(down.current).toBe(section);
    expect(down.trail).toEqual([heading]);

    const lowest = descendSelection(down.current, down.trail);
    expect(lowest.current).toBe(heading);
    expect(lowest.trail).toEqual([]);
  });

  it("never ascends past body and falls back to the first child when descending", () => {
    const { body, main, section } = selectorTree();
    const html = selectorNode("html", { x: 0, y: 0, width: 800, height: 600 });
    body.parentElement = html;

    expect(ascendSelection(body, []).current).toBe(body);
    expect(ascendSelection(body, []).trail).toEqual([]);

    const fromBody = descendSelection(body, []);
    expect(fromBody.current).toBe(main);
    expect(fromBody.trail).toEqual([]);

    const fromMain = descendSelection(main, []);
    expect(fromMain.current).toBe(section);
    expect(fromMain.trail).toEqual([]);
  });

  it("keeps the parent trail bounded", () => {
    const rect: SelectorRect = { x: 0, y: 0, width: 800, height: 600 };
    let deepest = selectorNode("body", rect);
    for (let i = 0; i < 20; i++) {
      const child = selectorNode("div", rect, { parentElement: deepest });
      deepest.firstElementChild = child;
      deepest = child;
    }

    let walk = ascendSelection(deepest, []);
    for (let i = 0; i < 20; i++) {
      walk = ascendSelection(walk.current, walk.trail);
    }
    expect(walk.trail.length).toBeLessThanOrEqual(12);
  });
});
