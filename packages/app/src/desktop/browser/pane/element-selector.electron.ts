import type { BrowserElementAttachment } from "@/attachments/types";

export type BrowserElementSelection = Omit<BrowserElementAttachment, "formatted" | "comment"> & {
  attributes?: Record<string, string>;
  /** Set when the selection came from a dragged area instead of an element click. */
  area?: true;
};

export type ElementSelectorMode = "annotate" | "screenshot";

export type ElementSelectorOutcome =
  | { type: "selected"; mode: ElementSelectorMode; selection: BrowserElementSelection }
  | { type: "cancelled" }
  | { type: "failed"; reason: "loading" | "timeout" | "unavailable" };

export type ElementSelectorStartResult = "started" | "loading" | "unavailable";

export interface ElementSelectorWebview extends HTMLElement {
  isLoading?: () => boolean;
  executeJavaScript?: (code: string) => Promise<unknown>;
}

interface ElementSelectorSession {
  mode: ElementSelectorMode;
  token: string;
  webview: ElementSelectorWebview;
  onFinish: (outcome: ElementSelectorOutcome) => void;
  stopPolling?: () => void;
  timeoutId?: number;
}

export interface ElementSelectorController {
  start(input: {
    webview: ElementSelectorWebview;
    mode: ElementSelectorMode;
    onFinish: (outcome: ElementSelectorOutcome) => void;
  }): ElementSelectorStartResult;
  cancel(): void;
  stopForWebview(webview: ElementSelectorWebview): void;
}

export interface ElementSelectorRuntime {
  token(): string;
  install(
    webview: ElementSelectorWebview,
    sessionToken: string,
  ): Promise<"installed" | "loading" | "unavailable">;
  watch(
    webview: ElementSelectorWebview,
    sessionToken: string,
    onResult: (selection: BrowserElementSelection | null) => void,
  ): () => void;
  clear(webview: ElementSelectorWebview, sessionToken: string): void;
  destroy(webview: ElementSelectorWebview, sessionToken: string): void;
  timeout(callback: () => void): number;
  cancelTimeout(timeoutId: number): void;
}

const SELECTOR_TIMEOUT_MS = 30_000;

export interface SelectorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SelectorElementLike {
  tagName: string;
  id: string;
  className: string;
  innerText: string;
  outerHTML: string;
  attributes: { length: number; [index: number]: { name: string; value: string } };
  parentElement: SelectorElementLike | null;
  firstElementChild: SelectorElementLike | null;
  previousElementSibling: SelectorElementLike | null;
  children: { length: number; [index: number]: SelectorElementLike };
  getBoundingClientRect(): SelectorRect;
}

export interface SelectionWalk {
  current: SelectorElementLike;
  trail: SelectorElementLike[];
}

export interface SelectorDescription {
  element: SelectorElementLike;
  rect: SelectorRect;
  text: string;
  computedStyles: Record<string, string>;
  reactSource: BrowserElementSelection["reactSource"];
  url: string;
  area?: boolean;
}

export interface SelectorHelpers {
  dragRect(startX: number, startY: number, endX: number, endY: number): SelectorRect;
  rectContainsRect(outer: SelectorRect, inner: SelectorRect): boolean;
  rectsIntersect(a: SelectorRect, b: SelectorRect): boolean;
  ascendSelection(
    current: SelectorElementLike,
    trail: readonly SelectorElementLike[],
  ): SelectionWalk;
  descendSelection(
    current: SelectorElementLike,
    trail: readonly SelectorElementLike[],
  ): SelectionWalk;
  smallestContainingElement(
    candidateChains: readonly (readonly SelectorElementLike[])[],
    rect: SelectorRect,
  ): SelectorElementLike | null;
  firstSelectorClass(classNames: readonly string[]): string;
  buildSelector(el: SelectorElementLike): string;
  getParentChain(el: SelectorElementLike, depth: number): string[];
  getChildSummary(el: SelectorElementLike, max: number): string[];
  describeSelectorElement(input: SelectorDescription): BrowserElementSelection;
}

// Literal source, not function.toString(): bundler minification must not rename these names.
export const selectorHelperSource = String.raw`
function dragRect(startX, startY, endX, endY) {
  var x = Math.min(startX, endX);
  var y = Math.min(startY, endY);
  return { x: x, y: y, width: Math.abs(endX - startX), height: Math.abs(endY - startY) };
}

function rectContainsRect(outer, inner) {
  return inner.x >= outer.x && inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height;
}

function rectsIntersect(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width &&
    a.y < b.y + b.height && b.y < a.y + a.height;
}

function ascendSelection(current, trail) {
  var parent = current.parentElement;
  if (current.tagName.toLowerCase() === "body" || !parent || parent.tagName.toLowerCase() === "html") {
    return { current: current, trail: trail.slice() };
  }
  var nextTrail = trail.slice();
  if (nextTrail.length >= 12) nextTrail.shift();
  nextTrail.push(current);
  return { current: parent, trail: nextTrail };
}

function descendSelection(current, trail) {
  var nextTrail = trail.slice();
  var previousChild = nextTrail.pop();
  if (previousChild) return { current: previousChild, trail: nextTrail };
  if (!current.firstElementChild) return { current: current, trail: nextTrail };
  return { current: current.firstElementChild, trail: nextTrail };
}

function smallestContainingElement(candidateChains, rect) {
  var best = null;
  var bestArea = Infinity;
  for (var i = 0; i < candidateChains.length; i++) {
    var chain = candidateChains[i];
    for (var j = 0; j < chain.length; j++) {
      var element = chain[j];
      var bounds = element.getBoundingClientRect();
      if (!rectContainsRect(bounds, rect)) continue;
      var area = bounds.width * bounds.height;
      if (area < bestArea) {
        best = element;
        bestArea = area;
      }
    }
  }
  return best;
}

function firstSelectorClass(classNames) {
  for (var i = 0; i < classNames.length; i++) {
    var value = String(classNames[i]).trim();
    if (value && value.indexOf("__paseo") !== 0) return value;
  }
  return "";
}

function buildSelector(el) {
  if (el.id) return "#" + el.id;
  var path = [];
  var current = el;
  while (current && current.tagName) {
    var segment = current.tagName.toLowerCase();
    if (current.id) {
      path.unshift("#" + current.id);
      break;
    }
    var sibling = current;
    var nth = 1;
    while ((sibling = sibling.previousElementSibling)) {
      if (sibling.tagName === current.tagName) nth++;
    }
    if (nth > 1) segment += ":nth-of-type(" + nth + ")";
    path.unshift(segment);
    current = current.parentElement;
  }
  return path.join(" > ");
}

function getParentChain(el, depth) {
  var chain = [];
  var current = el.parentElement;
  for (var i = 0; i < depth && current; i++) {
    var description = current.tagName.toLowerCase();
    if (current.id) description += "#" + current.id;
    var classes = String(current.className || "").trim().replace(/ +/g, " ").split(" ").slice(0, 2).join(".");
    if (classes) description += "." + classes;
    chain.push(description);
    current = current.parentElement;
  }
  return chain;
}

function getChildSummary(el, max) {
  var children = [];
  var limit = Math.min(el.children.length, max);
  for (var i = 0; i < limit; i++) {
    var child = el.children[i];
    var description = child.tagName.toLowerCase();
    if (child.id) description += "#" + child.id;
    children.push(description);
  }
  if (el.children.length > max) children.push("...(" + el.children.length + " total)");
  return children;
}

function describeSelectorElement(input) {
  var el = input.element;
  var attributes = {};
  for (var i = 0; i < el.attributes.length; i++) {
    attributes[el.attributes[i].name] = el.attributes[i].value;
  }
  var selection = {
    tag: el.tagName.toLowerCase(),
    text: String(input.text || "").substring(0, 500),
    selector: buildSelector(el),
    attributes: attributes,
    url: input.url,
    outerHTML: el.outerHTML.substring(0, 2000),
    computedStyles: input.computedStyles,
    reactSource: input.reactSource,
    boundingRect: {
      x: Math.round(input.rect.x),
      y: Math.round(input.rect.y),
      width: Math.round(input.rect.width),
      height: Math.round(input.rect.height)
    },
    parentChain: getParentChain(el, 5),
    children: getChildSummary(el, 8)
  };
  if (input.area) selection.area = true;
  return selection;
}
`;

function executeWebviewJavaScript(webview: ElementSelectorWebview, code: string): Promise<unknown> {
  if (!webview.isConnected) {
    return Promise.resolve(null);
  }
  try {
    return webview.executeJavaScript?.(code) ?? Promise.resolve(null);
  } catch (error) {
    return Promise.reject(error);
  }
}

function ignoreWebviewJavaScriptError() {}

function destroyWebviewSelector(webview: ElementSelectorWebview, sessionToken: string): void {
  const token = JSON.stringify(sessionToken);
  void executeWebviewJavaScript(
    webview,
    `if (window.__paseoSelector?.sessionToken === ${token}) window.__paseoSelector.destroy();`,
  ).catch(ignoreWebviewJavaScriptError);
}

function clearWebviewSelector(webview: ElementSelectorWebview, sessionToken: string): void {
  const token = JSON.stringify(sessionToken);
  void executeWebviewJavaScript(
    webview,
    `if (window.__paseoSelector?.sessionToken === ${token}) window.__paseoSelector.destroy(); if (window.__paseoSelectorResult?.__paseoSessionToken === ${token}) window.__paseoSelectorResult = null;`,
  ).catch(ignoreWebviewJavaScriptError);
}

function readSelectorInstallation(
  value: unknown,
  sessionToken: string,
): "installed" | "loading" | "unavailable" {
  if (value === null || typeof value !== "object") {
    return "unavailable";
  }
  if (Reflect.get(value, "sessionToken") !== sessionToken) {
    return "unavailable";
  }
  if (Reflect.get(value, "installed") === true) {
    return "installed";
  }
  return Reflect.get(value, "reason") === "document-loading" ? "loading" : "unavailable";
}

function startSelectorResultPolling(input: {
  webview: ElementSelectorWebview;
  sessionToken: string;
  onResult: (selection: BrowserElementSelection | null) => void;
}): () => void {
  const { webview, sessionToken, onResult } = input;
  const token = JSON.stringify(sessionToken);
  let stopped = false;
  let timerId: number | undefined;

  const schedule = () => {
    if (!stopped) {
      timerId = window.setTimeout(poll, 200);
    }
  };
  const poll = () => {
    void (async () => {
      try {
        const raw = await executeWebviewJavaScript(
          webview,
          `JSON.stringify(window.__paseoSelectorResult?.__paseoSessionToken === ${token} ? window.__paseoSelectorResult : null)`,
        );
        const result = typeof raw === "string" ? JSON.parse(raw) : null;
        if (!result) {
          schedule();
          return;
        }
        stopped = true;
        await executeWebviewJavaScript(
          webview,
          `if (window.__paseoSelectorResult?.__paseoSessionToken === ${token}) window.__paseoSelectorResult = null;`,
        ).catch(ignoreWebviewJavaScriptError);
        const cancelled = result.__cancelled === true;
        delete result.__cancelled;
        delete result.__paseoSessionToken;
        onResult(cancelled ? null : (result as BrowserElementSelection));
      } catch {
        schedule();
      }
    })();
  };

  schedule();
  return () => {
    stopped = true;
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
    }
  };
}

export function buildElementSelectorScript(sessionToken: string): string {
  const token = JSON.stringify(sessionToken);
  return `
    (function() {
      ${selectorHelperSource}
      var sessionToken = ${token};
      if (document.readyState === 'loading' || !document.head || !document.documentElement) {
        return { installed: false, reason: 'document-loading', sessionToken: sessionToken };
      }
      if (window.__paseoSelector) { window.__paseoSelector.destroy(); }
      window.__paseoSelectorResult = null;
      var style = document.createElement('style');
      style.textContent = [
        '.__paseo-hover { outline: 2px solid #3b82f6 !important; outline-offset: 2px !important; cursor: crosshair !important; }',
        '.__paseo-select-mode, .__paseo-select-mode * { cursor: crosshair !important; user-select: none !important; }',
        '.__paseo-select-mode *, .__paseo-select-mode *::before, .__paseo-select-mode *::after { animation: none !important; transition: none !important; }',
        '.__paseo-select-mode :is(button, input, select, textarea):disabled { pointer-events: none !important; }',
        '.__paseo-select-mode iframe, .__paseo-select-mode video, .__paseo-select-mode audio { pointer-events: none !important; }',
        '.__paseo-hover-label { position: fixed; z-index: 2147483647; pointer-events: none; max-width: 360px; padding: 4px 8px; border-radius: 6px; background: rgba(24,24,27,0.96); color: #fff; font: 500 11px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace; box-shadow: 0 2px 10px rgba(0,0,0,0.35); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
        '.__paseo-hover-label .__paseo-tag { color: #93c5fd; }',
        '.__paseo-hover-label .__paseo-cls { color: #fcd34d; margin-left: 6px; }',
        '.__paseo-area { position: fixed; z-index: 2147483647; pointer-events: none; box-sizing: border-box; display: none; border: 1px dashed #3b82f6; background: rgba(59,130,246,0.12); }',
      ].join('\\n');
      document.head.appendChild(style);
      document.documentElement.classList.add('__paseo-select-mode');
      var hoverLabel = document.createElement('div');
      hoverLabel.className = '__paseo-hover-label';
      hoverLabel.style.display = 'none';
      document.documentElement.appendChild(hoverLabel);
      var areaBox = document.createElement('div');
      areaBox.className = '__paseo-area';
      document.documentElement.appendChild(areaBox);
      var last = null;
      var current = null;
      var trail = [];
      var walkOrigin = null;
      var down = null;
      var dragging = false;
      var SHOW_TEXT = 4; // NodeFilter.SHOW_TEXT, without depending on a page global
      function escapeHtml(value) {
        return String(value).replace(/[&<>"]/g, function(ch) {
          return ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : '&quot;';
        });
      }
      function describeElement(el) {
        var tag = el.tagName ? el.tagName.toLowerCase() : 'node';
        var parts = ['<span class="__paseo-tag">' + escapeHtml(tag) + '</span>'];
        var classes = el.classList ? Array.prototype.slice.call(el.classList, 0) : String(el.className || '').split(/\\s+/);
        var cls = firstSelectorClass(classes);
        if (cls) parts.push('<span class="__paseo-cls">.' + escapeHtml(cls) + '</span>');
        return { html: parts.join(''), rect: el.getBoundingClientRect() };
      }
      function positionLabel(rect, e) {
        var lw = hoverLabel.offsetWidth || 0;
        var lh = hoverLabel.offsetHeight || 0;
        var top = rect.top - lh - 6;
        if (top < 4) top = rect.bottom + 6;
        if (top + lh > window.innerHeight - 4) top = Math.max(4, (e ? e.clientY : rect.top) - lh - 6);
        var left = rect.left;
        if (left + lw > window.innerWidth - 4) left = Math.max(4, window.innerWidth - lw - 4);
        if (left < 4) left = 4;
        hoverLabel.style.top = Math.round(top) + 'px';
        hoverLabel.style.left = Math.round(left) + 'px';
      }
      function highlight(el, e) {
        if (last && last !== el) last.classList.remove('__paseo-hover');
        if (!el) {
          last = null;
          hoverLabel.style.display = 'none';
          return;
        }
        el.classList.add('__paseo-hover');
        last = el;
        current = el;
        try {
          var info = describeElement(el);
          hoverLabel.innerHTML = info.html;
          hoverLabel.style.display = 'block';
          positionLabel(info.rect, e);
        } catch (err) {
          hoverLabel.style.display = 'none';
        }
      }
      function onMove(e) {
        e.preventDefault();
        e.stopPropagation();
        if (down) {
          var rect = dragRect(down.x, down.y, e.clientX, e.clientY);
          if (Math.abs(e.clientX - down.x) > 4 || Math.abs(e.clientY - down.y) > 4) dragging = true;
          if (dragging) {
            areaBox.style.display = 'block';
            areaBox.style.left = Math.round(rect.x) + 'px';
            areaBox.style.top = Math.round(rect.y) + 'px';
            areaBox.style.width = Math.round(rect.width) + 'px';
            areaBox.style.height = Math.round(rect.height) + 'px';
            highlight(null, null);
            return;
          }
        }
        var el = e.target;
        if (!el || el.nodeType !== 1) return;
        if (el === walkOrigin) return;
        walkOrigin = el;
        trail = [];
        highlight(el, e);
      }
      function onDown(e) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (down) return;
        down = { x: e.clientX, y: e.clientY };
        dragging = false;
      }
      function elementsAtPoint(x, y) {
        if (document.elementsFromPoint) return document.elementsFromPoint(x, y) || [];
        var el = document.elementFromPoint(x, y);
        return el ? [el] : [];
      }
      function getReactSource(el) {
        var keys = Object.keys(el);
        for (var i = 0; i < keys.length; i++) {
          if (keys[i].startsWith('__reactFiber$') || keys[i].startsWith('__reactInternalInstance$')) {
            var fiber = el[keys[i]];
            while (fiber) {
              if (fiber._debugSource) {
                return {
                  fileName: fiber._debugSource.fileName || null,
                  lineNumber: fiber._debugSource.lineNumber || null,
                  columnNumber: fiber._debugSource.columnNumber || null,
                  componentName: (fiber.type && (typeof fiber.type === 'string' ? fiber.type : fiber.type.displayName || fiber.type.name)) || null
                };
              }
              if (fiber._debugOwner) { fiber = fiber._debugOwner; }
              else if (fiber.return) { fiber = fiber.return; }
              else break;
            }
          }
        }
        return null;
      }
      function getRelevantStyles(el) {
        var cs = window.getComputedStyle(el);
        var pick = ['display','position','width','height','color','background-color','font-size','font-family','padding','margin','border','flex','grid-template-columns','gap','overflow','opacity','z-index'];
        var out = {};
        pick.forEach(function(p) {
          var v = cs.getPropertyValue(p);
          if (v && v !== 'none' && v !== 'normal' && v !== 'auto' && v !== '0px' && v !== 'rgba(0, 0, 0, 0)') out[p] = v;
        });
        return out;
      }
      function finish(result) {
        destroy();
        window.__paseoSelectorResult = result;
      }
      function buildResult(el, rect, text, isArea) {
        var result = describeSelectorElement({
          element: el,
          rect: rect,
          text: text,
          computedStyles: getRelevantStyles(el),
          reactSource: getReactSource(el),
          url: location.href,
          area: isArea
        });
        result.__paseoSessionToken = sessionToken;
        return result;
      }
      function collectAreaText(root, rect, limit) {
        var walker = document.createTreeWalker(root, SHOW_TEXT, null);
        var parts = [];
        var total = 0;
        var node = walker.nextNode();
        while (node && total < limit) {
          var parent = node.parentNode;
          var tag = parent && parent.tagName ? parent.tagName.toLowerCase() : '';
          var isHidden = tag === 'script' || tag === 'style' || tag === 'noscript' ||
            String(parent && parent.className || '').indexOf('__paseo') === 0;
          var value = isHidden ? '' : String(node.nodeValue || '').replace(/\\s+/g, ' ').trim();
          if (value) {
            var range = document.createRange();
            range.selectNodeContents(node);
            if (rectsIntersect(range.getBoundingClientRect(), rect)) {
              var remaining = limit - total;
              parts.push(value.substring(0, remaining));
              total += Math.min(value.length, remaining);
            }
          }
          if (total >= limit) break;
          node = walker.nextNode();
        }
        return parts.join('\\n').substring(0, limit);
      }
      function swallowNextClick() {
        var timer = null;
        var swallow = function(e) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          document.removeEventListener('click', swallow, true);
          if (timer !== null) window.clearTimeout(timer);
        };
        document.addEventListener('click', swallow, true);
        timer = window.setTimeout(function() {
          document.removeEventListener('click', swallow, true);
        }, 300);
      }
      function selectArea(rect) {
        areaBox.style.display = 'none';
        var insetX = Math.min(1, rect.width / 2);
        var insetY = Math.min(1, rect.height / 2);
        var left = rect.x + insetX;
        var right = rect.x + rect.width - insetX;
        var top = rect.y + insetY;
        var bottom = rect.y + rect.height - insetY;
        var points = [
          [left, top], [right, top], [left, bottom], [right, bottom],
          [rect.x + rect.width / 2, rect.y + rect.height / 2]
        ];
        var chains = [];
        for (var i = 0; i < points.length; i++) {
          var stack = elementsAtPoint(points[i][0], points[i][1]);
          var chain = [];
          for (var j = 0; j < stack.length && chain.length < 24; j++) {
            if (stack[j].nodeType === 1) chain.push(stack[j]);
          }
          if (chain.length) chains.push(chain);
        }
        var element = smallestContainingElement(chains, rect) || document.body;
        var text = collectAreaText(document.body, rect, 500);
        swallowNextClick();
        finish(buildResult(element, rect, text, true));
      }
      function onUp(e) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (!down) return;
        var start = down;
        down = null;
        if (!dragging) return;
        dragging = false;
        selectArea(dragRect(start.x, start.y, e.clientX, e.clientY));
      }
      function onClick(e) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        down = null;
        dragging = false;
        var el = e.target;
        if (!el || el.nodeType !== 1) return;
        var rect = el.getBoundingClientRect();
        finish(buildResult(el, rect, (el.innerText || '').substring(0, 500), false));
      }
      function onKey(e) {
        if (e.key === 'Escape') {
          destroy();
          window.__paseoSelectorResult = { __cancelled: true, __paseoSessionToken: sessionToken };
          return;
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          if (!current) return;
          var walk = e.key === 'ArrowUp' ? ascendSelection(current, trail) : descendSelection(current, trail);
          current = walk.current;
          trail = walk.trail;
          highlight(current, null);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          if (!current) return;
          var rect = current.getBoundingClientRect();
          finish(buildResult(current, rect, (current.innerText || '').substring(0, 500), false));
        }
      }
      function blockEvent(e) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
      function destroy() {
        document.removeEventListener('mousemove', onMove, true);
        document.removeEventListener('pointermove', onMove, true);
        document.removeEventListener('mousedown', onDown, true);
        document.removeEventListener('pointerdown', onDown, true);
        document.removeEventListener('mouseup', onUp, true);
        document.removeEventListener('pointerup', onUp, true);
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('mousedown', blockEvent, true);
        document.removeEventListener('mouseup', blockEvent, true);
        document.removeEventListener('auxclick', blockEvent, true);
        document.removeEventListener('pointerdown', blockEvent, true);
        document.removeEventListener('pointerup', blockEvent, true);
        document.removeEventListener('touchstart', blockEvent, true);
        document.removeEventListener('touchend', blockEvent, true);
        document.removeEventListener('focus', blockEvent, true);
        document.removeEventListener('submit', blockEvent, true);
        document.documentElement.classList.remove('__paseo-select-mode');
        if (last) last.classList.remove('__paseo-hover');
        if (hoverLabel.parentNode) hoverLabel.parentNode.removeChild(hoverLabel);
        if (areaBox.parentNode) areaBox.parentNode.removeChild(areaBox);
        style.remove();
        window.__paseoSelector = null;
      }
      document.addEventListener('mousemove', onMove, true);
      document.addEventListener('pointermove', onMove, true);
      document.addEventListener('mousedown', onDown, true);
      document.addEventListener('pointerdown', onDown, true);
      document.addEventListener('mouseup', onUp, true);
      document.addEventListener('pointerup', onUp, true);
      document.addEventListener('click', onClick, true);
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('mousedown', blockEvent, true);
      document.addEventListener('mouseup', blockEvent, true);
      document.addEventListener('auxclick', blockEvent, true);
      document.addEventListener('pointerdown', blockEvent, true);
      document.addEventListener('pointerup', blockEvent, true);
      document.addEventListener('touchstart', blockEvent, true);
      document.addEventListener('touchend', blockEvent, true);
      document.addEventListener('focus', blockEvent, true);
      document.addEventListener('submit', blockEvent, true);
      window.__paseoSelector = { destroy: destroy, sessionToken: sessionToken };
      return { installed: true, sessionToken: sessionToken };
    })()
  `;
}

function browserSelectorRuntime(): ElementSelectorRuntime {
  let sequence = 0;
  return {
    token() {
      sequence += 1;
      return `${sequence}:${crypto.randomUUID()}`;
    },
    async install(webview, sessionToken) {
      const result = await executeWebviewJavaScript(
        webview,
        buildElementSelectorScript(sessionToken),
      );
      return readSelectorInstallation(result, sessionToken);
    },
    watch: (webview, sessionToken, onResult) =>
      startSelectorResultPolling({ webview, sessionToken, onResult }),
    clear: clearWebviewSelector,
    destroy: destroyWebviewSelector,
    timeout: (callback) => window.setTimeout(callback, SELECTOR_TIMEOUT_MS),
    cancelTimeout: (timeoutId) => window.clearTimeout(timeoutId),
  };
}

class ElementSelectorOwner implements ElementSelectorController {
  private current: ElementSelectorSession | null = null;

  constructor(private readonly runtime: ElementSelectorRuntime) {}

  start({
    webview,
    mode,
    onFinish,
  }: Parameters<ElementSelectorController["start"]>[0]): ElementSelectorStartResult {
    if (!webview.isConnected) return "unavailable";
    if (webview.isLoading?.()) return "loading";
    if (this.current) this.finish(this.current, { type: "cancelled" }, "clear");
    const session: ElementSelectorSession = {
      mode,
      token: this.runtime.token(),
      webview,
      onFinish,
    };
    this.current = session;
    session.timeoutId = this.runtime.timeout(() =>
      this.finish(session, { type: "failed", reason: "timeout" }, "destroy"),
    );
    void this.install(session);
    return "started";
  }

  cancel(): void {
    if (this.current) this.finish(this.current, { type: "cancelled" }, "clear");
  }

  stopForWebview(webview: ElementSelectorWebview): void {
    if (this.current?.webview === webview) {
      this.finish(this.current, { type: "cancelled" }, "destroy");
    }
  }

  private async install(session: ElementSelectorSession): Promise<void> {
    let state: "installed" | "loading" | "unavailable";
    try {
      state = await this.runtime.install(session.webview, session.token);
    } catch {
      this.finish(session, { type: "failed", reason: "unavailable" }, "destroy");
      return;
    }
    if (this.current !== session) {
      if (state === "installed") this.runtime.destroy(session.webview, session.token);
      return;
    }
    if (state !== "installed") {
      this.finish(session, { type: "failed", reason: state }, null);
      return;
    }
    session.stopPolling = this.runtime.watch(session.webview, session.token, (selection) =>
      this.finish(
        session,
        selection ? { type: "selected", mode: session.mode, selection } : { type: "cancelled" },
        null,
      ),
    );
  }

  private finish(
    session: ElementSelectorSession,
    outcome: ElementSelectorOutcome,
    cleanup: "clear" | "destroy" | null,
  ): boolean {
    if (this.current !== session) return false;
    session.stopPolling?.();
    session.stopPolling = undefined;
    if (session.timeoutId !== undefined) {
      this.runtime.cancelTimeout(session.timeoutId);
      session.timeoutId = undefined;
    }
    this.current = null;
    if (cleanup) this.runtime[cleanup](session.webview, session.token);
    session.onFinish(outcome);
    return true;
  }
}

export function createElementSelectorController(
  runtime: ElementSelectorRuntime = browserSelectorRuntime(),
): ElementSelectorController {
  return new ElementSelectorOwner(runtime);
}
