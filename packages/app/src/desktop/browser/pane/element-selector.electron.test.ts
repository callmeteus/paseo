import { describe, expect, it } from "vitest";
import {
  buildElementSelectorScript,
  createElementSelectorController,
  selectorHelperSource,
  type BrowserElementSelection,
  type ElementSelectorOutcome,
  type ElementSelectorRuntime,
  type ElementSelectorWebview,
  type SelectorElementLike,
  type SelectorHelpers,
  type SelectorRect,
} from "./element-selector.electron";

function loadHelpers(): SelectorHelpers {
  const build = new Function(
    `${selectorHelperSource}\nreturn {
      dragRect: dragRect,
      rectContainsRect: rectContainsRect,
      rectsIntersect: rectsIntersect,
      ascendSelection: ascendSelection,
      descendSelection: descendSelection,
      smallestContainingElement: smallestContainingElement,
      firstSelectorClass: firstSelectorClass,
      buildSelector: buildSelector,
      getParentChain: getParentChain,
      getChildSummary: getChildSummary,
      describeSelectorElement: describeSelectorElement
    };`,
  ) as () => SelectorHelpers;
  return build();
}

const helpers = loadHelpers();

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

describe("injected helper source", () => {
  it("keeps helper names literal when evaluated in isolation", () => {
    expect(helpers.dragRect(5, 7, 25, 37)).toEqual({ x: 5, y: 7, width: 20, height: 30 });
    expect(
      helpers.rectContainsRect(
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 1, y: 1, width: 2, height: 2 },
      ),
    ).toBe(true);
    expect(
      helpers.rectsIntersect(
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 10, y: 10, width: 2, height: 2 },
      ),
    ).toBe(false);
    expect(helpers.firstSelectorClass(["__paseo-hover", " e7-auth-heading "])).toBe(
      "e7-auth-heading",
    );
    expect(buildElementSelectorScript("session-1")).toContain(
      "function describeSelectorElement(input)",
    );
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
    const rect = helpers.dragRect(180, 160, 30, 40);
    expect(rect).toEqual({ x: 30, y: 40, width: 150, height: 120 });

    const container = helpers.smallestContainingElement(
      [
        [heading, section, main, body],
        [paragraph, section, main, body],
        [section, main, body],
      ],
      rect,
    );
    expect(container).toBe(section);

    const selection = helpers.describeSelectorElement({
      element: container ?? body,
      rect,
      text: "Sign in\nWelcome back",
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
    const selection = helpers.describeSelectorElement({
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
});

describe("browser selector arrow adjustment", () => {
  it("walks up to the parent and back down to the child it came from", () => {
    const { main, section, heading } = selectorTree();

    const up = helpers.ascendSelection(heading, []);
    expect(up.current).toBe(section);
    expect(up.trail).toEqual([heading]);

    const higher = helpers.ascendSelection(up.current, up.trail);
    expect(higher.current).toBe(main);
    expect(higher.trail).toEqual([heading, section]);

    const down = helpers.descendSelection(higher.current, higher.trail);
    expect(down.current).toBe(section);
    expect(down.trail).toEqual([heading]);

    const lowest = helpers.descendSelection(down.current, down.trail);
    expect(lowest.current).toBe(heading);
    expect(lowest.trail).toEqual([]);
  });

  it("never ascends past body and falls back to the first child when descending", () => {
    const { body, main, section } = selectorTree();
    const html = selectorNode("html", { x: 0, y: 0, width: 800, height: 600 });
    body.parentElement = html;

    expect(helpers.ascendSelection(body, []).current).toBe(body);
    expect(helpers.ascendSelection(body, []).trail).toEqual([]);

    const fromBody = helpers.descendSelection(body, []);
    expect(fromBody.current).toBe(main);
    expect(fromBody.trail).toEqual([]);

    const fromMain = helpers.descendSelection(main, []);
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

    let walk = helpers.ascendSelection(deepest, []);
    for (let i = 0; i < 20; i++) {
      walk = helpers.ascendSelection(walk.current, walk.trail);
    }
    expect(walk.trail.length).toBeLessThanOrEqual(12);
  });
});

interface FakeRect extends SelectorRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

interface FakeClassList {
  readonly length: number;
  [index: number]: string | undefined;
  add(value: string): void;
  remove(value: string): void;
  contains(value: string): void;
}

interface FakeTextNode {
  nodeType: number;
  nodeValue: string;
  parentNode: FakeElement;
}

interface FakeElement {
  nodeType: number;
  nodeValue: string | null;
  tagName: string;
  id: string;
  className: string;
  innerText: string;
  outerHTML: string;
  attributes: Array<{ name: string; value: string }>;
  parentElement: FakeElement | null;
  parentNode: FakeElement | null;
  firstElementChild: FakeElement | null;
  previousElementSibling: FakeElement | null;
  children: FakeElement[];
  childNodes: FakeElement[];
  style: Record<string, string>;
  textContent: string;
  innerHTML: string;
  offsetWidth: number;
  offsetHeight: number;
  classList: FakeClassList;
  appendChild(child: FakeElement): FakeElement;
  removeChild(child: FakeElement): void;
  remove(): void;
  querySelectorAll(): FakeElement[];
  getBoundingClientRect(): FakeRect;
}

interface FakeEvent {
  key?: string;
  clientX?: number;
  clientY?: number;
  target?: FakeElement;
  defaultPrevented: boolean;
  immediateStopped: boolean;
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation(): void;
}

interface FakeRange {
  selectNodeContents(node: FakeTextNode): void;
  getBoundingClientRect(): FakeRect;
}

interface FakeWindow {
  innerWidth: number;
  innerHeight: number;
  __paseoSelector?: { sessionToken?: string; destroy?: () => void } | null;
  __paseoSelectorResult?: Record<string, unknown> | null;
  getComputedStyle(element: FakeElement): { getPropertyValue(name: string): string };
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number): void;
  timers: Array<{ id: number; callback: () => void; ms: number; cleared: boolean }>;
}

function fakeRect(x: number, y: number, width: number, height: number): FakeRect {
  return { x, y, width, height, top: y, left: x, right: x + width, bottom: y + height };
}

function fakeClassList(): FakeClassList {
  const values: string[] = [];
  const list = {
    get length() {
      return values.length;
    },
    add(value: string) {
      if (!values.includes(value)) values.push(value);
    },
    remove(value: string) {
      const index = values.indexOf(value);
      if (index >= 0) values.splice(index, 1);
    },
    contains(value: string) {
      return values.includes(value);
    },
  } as FakeClassList;
  for (let index = 0; index < 2; index++) {
    Object.defineProperty(list, index, { get: () => values[index], configurable: true });
  }
  return list;
}

function fakeElement(
  tagName: string,
  rect: FakeRect,
  text: string,
  onTextRead: () => void,
): FakeElement {
  let storedText = text;
  const element: FakeElement = {
    nodeType: 1,
    nodeValue: null,
    tagName: tagName.toUpperCase(),
    id: "",
    className: "",
    get innerText() {
      onTextRead();
      return storedText;
    },
    set innerText(value: string) {
      storedText = value;
    },
    outerHTML: `<${tagName}>`,
    attributes: [],
    parentElement: null,
    parentNode: null,
    firstElementChild: null,
    previousElementSibling: null,
    children: [],
    childNodes: [],
    style: {},
    textContent: "",
    innerHTML: "",
    offsetWidth: 100,
    offsetHeight: 16,
    classList: fakeClassList(),
    appendChild(child: FakeElement) {
      child.parentNode = element;
      element.childNodes.push(child);
      return child;
    },
    removeChild(child: FakeElement) {
      child.parentNode = null;
      element.childNodes = element.childNodes.filter((node) => node !== child);
    },
    remove() {
      if (element.parentNode) element.parentNode.removeChild(element);
    },
    querySelectorAll: () => [],
    getBoundingClientRect: () => rect,
  };
  return element;
}

function fakeDom(
  buildTextNodes?: (elements: {
    heading: FakeElement;
    paragraph: FakeElement;
    script: FakeElement;
    outside: FakeElement;
  }) => FakeTextNode[],
) {
  const counters = { textReads: 0, walkerVisits: 0 };
  const documentElement = fakeElement("html", fakeRect(0, 0, 800, 600), "", () => {});
  const head = fakeElement("head", fakeRect(0, 0, 0, 0), "", () => {});
  const body = fakeElement("body", fakeRect(0, 0, 800, 600), "", () => counters.textReads++);
  const main = fakeElement("main", fakeRect(0, 0, 800, 600), "", () => counters.textReads++);
  const section = fakeElement(
    "section",
    fakeRect(10, 10, 300, 300),
    "",
    () => counters.textReads++,
  );
  const heading = fakeElement(
    "h2",
    fakeRect(20, 20, 200, 40),
    "Sign in",
    () => counters.textReads++,
  );
  const paragraph = fakeElement(
    "p",
    fakeRect(20, 80, 200, 60),
    "Welcome back",
    () => counters.textReads++,
  );
  const script = fakeElement(
    "script",
    fakeRect(20, 20, 200, 40),
    "ignored",
    () => counters.textReads++,
  );
  const outside = fakeElement(
    "p",
    fakeRect(500, 500, 20, 20),
    "outside",
    () => counters.textReads++,
  );
  heading.className = "e7-auth-heading";
  heading.classList.add("e7-auth-heading");
  paragraph.className = "welcome";
  section.className = "card";
  section.classList.add("card");
  section.parentElement = main;
  section.children = [heading, paragraph];
  section.firstElementChild = heading;
  heading.parentElement = section;
  paragraph.parentElement = section;
  paragraph.previousElementSibling = heading;
  main.parentElement = body;
  main.children = [section];
  main.firstElementChild = section;
  body.parentElement = documentElement;
  body.children = [main];
  body.firstElementChild = main;
  documentElement.appendChild(body);

  const nodes = buildTextNodes
    ? buildTextNodes({ heading, paragraph, script, outside })
    : [
        { nodeType: 3, nodeValue: "Sign in", parentNode: heading },
        { nodeType: 3, nodeValue: "ignored script", parentNode: script },
        { nodeType: 3, nodeValue: "Welcome back", parentNode: paragraph },
        { nodeType: 3, nodeValue: "outside", parentNode: outside },
      ];
  let nodeIndex = 0;
  const listeners: Record<
    string,
    Array<{ listener: (event: FakeEvent) => void; capture: boolean }>
  > = {};
  const addListener = (type: string, listener: (event: FakeEvent) => void, capture = false) => {
    (listeners[type] ??= []).push({ listener, capture });
  };
  const document: FakeDocument = {
    readyState: "complete",
    head,
    documentElement,
    body,
    createElement: (tag: string) =>
      fakeElement(tag, fakeRect(0, 0, 0, 0), "", () => counters.textReads++),
    addEventListener: addListener,
    removeEventListener: (type, listener) => {
      listeners[type] = (listeners[type] ?? []).filter((entry) => entry.listener !== listener);
    },
    elementsFromPoint: (x: number, y: number) => [
      y < 70 ? heading : paragraph,
      section,
      main,
      body,
      documentElement,
    ],
    elementFromPoint: () => heading,
    createTreeWalker: () => ({
      nextNode: () => {
        if (nodeIndex >= nodes.length) return null;
        counters.walkerVisits += 1;
        return nodes[nodeIndex++];
      },
    }),
    createRange: () => {
      let selected: FakeTextNode | null = null;
      const range: FakeRange = {
        selectNodeContents(node: FakeTextNode) {
          selected = node;
        },
        getBoundingClientRect() {
          return selected?.parentNode.getBoundingClientRect() ?? fakeRect(0, 0, 0, 0);
        },
      };
      return range;
    },
  };
  const window: FakeWindow = {
    innerWidth: 800,
    innerHeight: 600,
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    setTimeout: (callback, ms) => {
      const id = window.timers.length + 1;
      window.timers.push({ id, callback, ms, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const timer = window.timers.find((entry) => entry.id === id);
      if (timer) timer.cleared = true;
    },
    timers: [],
  };
  const location = { href: "https://example.test/form" };

  function fire(type: string, input: Partial<FakeEvent> = {}): FakeEvent {
    const event: FakeEvent = {
      defaultPrevented: false,
      immediateStopped: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
      stopImmediatePropagation() {
        this.immediateStopped = true;
      },
      ...input,
    };
    const entries = [...(listeners[type] ?? [])].sort(
      (left, right) => Number(right.capture) - Number(left.capture),
    );
    for (const entry of entries) {
      if (event.immediateStopped) break;
      entry.listener(event);
    }
    return event;
  }

  return {
    document,
    window,
    location,
    fire,
    addListener,
    documentElement,
    heading,
    section,
    paragraph,
    counters,
  };
}

interface FakeDocument {
  readyState: string;
  head: FakeElement;
  documentElement: FakeElement;
  body: FakeElement;
  createElement(tag: string): FakeElement;
  addEventListener(type: string, listener: (event: FakeEvent) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: FakeEvent) => void, capture?: boolean): void;
  elementsFromPoint(x: number, y: number): FakeElement[];
  elementFromPoint(x: number, y: number): FakeElement;
  createTreeWalker(
    root: FakeElement,
    whatToShow: number,
    filter: null,
  ): { nextNode(): FakeTextNode | null };
  createRange(): FakeRange;
}

function installScript(dom: ReturnType<typeof fakeDom>): void {
  const pageScript = new Function(
    "document",
    "window",
    "location",
    buildElementSelectorScript("session-1"),
  );
  pageScript(dom.document, dom.window, dom.location);
}

function dragArea(dom: ReturnType<typeof fakeDom>): void {
  dom.fire("mousemove", { target: dom.heading, clientX: 30, clientY: 30 });
  dom.fire("mousedown", { target: dom.heading, clientX: 30, clientY: 40 });
  dom.fire("mousemove", { target: dom.heading, clientX: 180, clientY: 160 });
  dom.fire("mouseup", { target: dom.heading, clientX: 180, clientY: 160 });
}

function areaSelection(dom: ReturnType<typeof fakeDom>): Record<string, unknown> {
  const result = dom.window.__paseoSelectorResult;
  expect(result).not.toBeNull();
  return result as Record<string, unknown>;
}

describe("generated guest selector script", () => {
  it("swallows the click that follows an area drag", () => {
    const dom = fakeDom();
    installScript(dom);
    let pageClicks = 0;
    dom.addListener("click", () => {
      pageClicks += 1;
    });

    dragArea(dom);
    expect(areaSelection(dom).area).toBe(true);

    const click = dom.fire("click", { target: dom.heading });
    expect(click.defaultPrevented).toBe(true);
    expect(pageClicks).toBe(0);

    const nextClick = dom.fire("click", { target: dom.heading });
    expect(nextClick.defaultPrevented).toBe(false);
    expect(pageClicks).toBe(1);
  });

  it("expires the click guard after 300 ms", () => {
    const dom = fakeDom();
    installScript(dom);
    let pageClicks = 0;
    dom.addListener("click", () => {
      pageClicks += 1;
    });

    dragArea(dom);
    const guard = dom.window.timers.find((timer) => timer.ms === 300);
    expect(guard).toBeDefined();
    if (!guard) throw new Error("missing click guard timer");
    guard.callback();

    const click = dom.fire("click", { target: dom.heading });
    expect(click.defaultPrevented).toBe(false);
    expect(pageClicks).toBe(1);
  });

  it("collects area text from intersecting text nodes without element scans", () => {
    const dom = fakeDom();
    installScript(dom);
    dragArea(dom);

    const selection = areaSelection(dom);
    expect(selection.text).toBe("Sign in\nWelcome back");
    expect(selection.boundingRect).toEqual({ x: 30, y: 40, width: 150, height: 120 });
    expect(dom.counters.textReads).toBe(0);
    expect(dom.counters.walkerVisits).toBe(4);
    expect(dom.window.__paseoSelector).toBeNull();
  });

  it("stops collecting area text at 500 characters", () => {
    const dom = fakeDom(({ heading }) => [
      { nodeType: 3, nodeValue: "x".repeat(600), parentNode: heading },
      { nodeType: 3, nodeValue: "never visited", parentNode: heading },
    ]);
    installScript(dom);
    dragArea(dom);

    expect(areaSelection(dom).text).toBe("x".repeat(500));
    expect(dom.counters.walkerVisits).toBe(1);
  });

  it("keeps the adjusted target when the pointer jitters over the same element", () => {
    const dom = fakeDom();
    installScript(dom);
    const label = dom.document.documentElement.childNodes.find(
      (element) => element.className === "__paseo-hover-label",
    );
    expect(label).toBeDefined();
    if (!label) throw new Error("missing hover label");

    dom.fire("mousemove", { target: dom.heading, clientX: 30, clientY: 30 });
    expect(label.innerHTML).toContain("h2");
    const up = dom.fire("keydown", { key: "ArrowUp" });
    expect(up.defaultPrevented).toBe(true);
    expect(label.innerHTML).toContain("section");

    dom.fire("mousemove", { target: dom.heading, clientX: 31, clientY: 30 });
    expect(label.innerHTML).toContain("section");

    dom.fire("mousemove", { target: dom.paragraph, clientX: 31, clientY: 90 });
    expect(label.innerHTML).toContain("p");
  });
});
