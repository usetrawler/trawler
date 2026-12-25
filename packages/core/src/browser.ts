import { createMCPClient } from "@ai-sdk/mcp";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createConnection } from "@playwright/mcp";
import { chromium, selectors, type Dialog, type ElementHandle, type Frame, type Locator, type Page, type Route } from "playwright";
import { jsonSchema, type Tool, type ToolSet } from "ai";
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { MAX_ARTIFACT_BYTES, MAX_URL } from "@usetrawler/protocol";
import { blockedAddresses, isBlockedAddress } from "./network.ts";
import { asShown, longFormsOf, MASK, MIN_SECRET_LENGTH, SecretScrubber } from "./secrets.ts";
import { captchaVendor, HOLDS_CAPTCHA, reportCaptchaForms } from "./captcha.ts";
import { botProtection, botProtectionNote, clearedNote, COLLECT_PAGE_SIGNALS, type BotProtection, type PageSignals } from "./bot-protection.ts";

export type { BotProtection } from "./bot-protection.ts";
import type { FieldKind } from "./session-tools.ts";
import type { AccountFormRead } from "./account-note.ts";

export const BROWSER_TOOLS = [
  "browser_navigate",
  "browser_navigate_back",
  "browser_snapshot",
  "browser_click",
  "browser_type",
  "browser_select_option",
  "browser_press_key",
  "browser_hover",
  "browser_wait_for",
  "browser_handle_dialog",
  "browser_file_upload",
] as const;

export const MIN_ACTION_GAP_MS = 1000;
const UNPACED = new Set(["browser_snapshot", "browser_wait_for"]);
const FILE_PARAMETERS = ["filename", "paths"];
const SECRET_MARK = "data-trawler-secret";
const EDITS_FIELDS = new Set(["browser_type", "browser_select_option"]);
const STRIP_SPECULATION = `(() => {
  const strip = (root) => root.querySelectorAll?.('script[type="speculationrules"]').forEach((el) => el.remove());
  new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) {
      if (n instanceof HTMLScriptElement && n.type === "speculationrules") n.remove();
      else if (n instanceof Element) strip(n);
    }
  }).observe(document, { childList: true, subtree: true });
})();`;
const MAX_HELD_FIELDS = 20;
const KEYS_SAFE_ON_SECRETS = new Set(["Enter", "Tab", "Shift+Tab", "Escape"]);
const FOCUS_CHECK_MS = 2000;
const HANDLE_READ_MS = 500;
const BOT_CHECK_MS = 1500;
const BOT_SETTLE_MS = 8000;
const BOT_SETTLE_STEP_MS = 1000;
const CLOSE_STEP_MS = 2000;
const FILLED_READ_MS = 5000;
const FIELD_GONE = /Execution context was destroyed|Target page, context or browser has been closed|frame was detached|not attached to the DOM/i;
const WITHHELD_UNREAD = "The action ran, but a field Trawler typed a password into could not be read, so its result is withheld to keep the password out of it. Do not repeat the action: call browser_snapshot to see the page, and navigate elsewhere if this keeps happening.";
const MAX_HELD_VALUE = 1000;
const MAX_KEPT_FROM_PAGE = 20;
const MAX_LONG_FORMS_FROM_PAGE = 100;
const WITHHELD_TOO_LONG = "The action ran, but a field Trawler typed a password into now holds a value too long to check, or keeps changing it, so its result is withheld to keep the password out of it. Do not repeat the action: navigate elsewhere.";
const WITHHELD_FOR_DIALOG = "The action ran, and a dialog is open on a page where Trawler typed a password, so its text is withheld to keep the password out of it. Answer the dialog with browser_handle_dialog, then call browser_snapshot.";
const SCREENSHOT_MS = 5000;
export const QUIET_MS = 300;
export const SETTLE_MS = 3000;
const SETTLE_STEP_MS = 50;
const APP_REQUESTS = new Set(["fetch", "xhr"]);
const DIALOG_GRACE_MS = 500;
const SILENT_LEAVE_PROMPT = /\["beforeunload" dialog with message ""\]/g;
const LEAVE_PROMPT = '"beforeunload" dialog: the browser asks "Leave site? Changes you made may not be saved."';
const dialogLine = (dialog: Dialog) =>
  dialog.type() === "beforeunload" && !dialog.message() ? `[${LEAVE_PROMPT}]` : `["${dialog.type()}" dialog with message "${dialog.message()}"]`;
const MAX_REFUSED_FIELDS = 50;
const keepRefusedFields = (key: string) => `(() => {
  const refused = new Map();
  Object.defineProperty(window, ${JSON.stringify(key)}, { value: refused });
  const keep = (event) => { if (refused.has(event.target) || refused.size < ${MAX_REFUSED_FIELDS}) refused.set(event.target, event); };
  document.addEventListener("invalid", keep, true);
  const attachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) {
    const root = attachShadow.call(this, init);
    if (root.mode === "open") root.addEventListener("invalid", keep, true);
    return root;
  };
})()`;
// The browser focuses the field it shows its own message at; checkValidity() fires the same event and shows nothing.
const SHOWN_VALIDATION = `(key) => {
  const kept = window[key];
  if (!(kept instanceof Map)) return null;
  const refused = [...kept].filter(([field, event]) => !event.defaultPrevented && field instanceof Element).map(([field]) => field);
  kept.clear();
  const shown = refused.find((el) => el.matches(":focus"));
  if (!shown) return null;
  const words = (text) => String(text ?? "").replace(/\\s+/g, " ").trim();
  const field = words(shown.labels?.[0]?.textContent) || words(shown.getAttribute("aria-label")) || words(shown.getAttribute("placeholder")) || words(shown.getAttribute("name"));
  const secret = shown.matches("input[type=password i], [${SECRET_MARK}]");
  return { field: field.slice(0, 100), message: secret ? "" : words(shown.validationMessage).slice(0, 300), others: refused.length - 1 };
}`;
const SENDS_A_FORM = /^(Numpad)?Enter$/;
interface ShownValidation {
  field: string;
  message: string;
  others: number;
}

export function validationNote(shown: ShownValidation): string {
  const field = shown.field ? `the field "${shown.field}"` : "a field";
  const message = shown.message ? `shows its own message there: "${shown.message}"` : "shows its own message there, left out here because the field holds a password.";
  const others = shown.others > 0 ? ` ${shown.others} other ${shown.others === 1 ? "field is" : "fields are"} refused as well.` : "";
  return `### The browser's own message\nThe browser refused what is in ${field} and ${message} A snapshot does not show this message, because it is not part of the page, but a user sees it.${others}`;
}

const MASK_COLOR = "#17191c";
const MASK_CHECK_MS = 2500;
const STEADY_MS = 20;
const SECRET_FIELDS = "trawler-secret-fields";
const FLAT_TEXT = "trawler-flat-text";
const LINE_AROUND = "trawler-line-around";
const MOVING = "trawler-moving";
const INVISIBLE = "\\p{Default_Ignorable_Code_Point}";
const DECODED_SECRETS = `(encoded) => new RegExp(new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))), "i")`;
const FLAT_CHILDREN_OF = `(node) => (node.localName === "slot" && node.getRootNode() instanceof ShadowRoot ? node.assignedNodes({ flatten: true }) : [...(node.shadowRoot ?? node).childNodes])`;
const FLAT_TEXT_OF = `(cache) => {
      const invisible = /${INVISIBLE}/gu;
      const flatTextOf = (node) => {
        if (node.nodeType === Node.TEXT_NODE) return node.data.replace(invisible, "");
        if (node.nodeType === Node.ELEMENT_NODE && node.matches("script, noscript, style") && !node.checkVisibility()) return "";
        let text = cache.get(node);
        if (text === undefined) cache.set(node, (text = flatChildrenOf(node).map(flatTextOf).join("")));
        return text;
      };
      return flatTextOf;
    }`;
const SHADOW_ROOTS_UNDER = `(scope) => {
      const roots = [];
      const visit = (tree) => {
        for (const el of tree.querySelectorAll("*")) {
          if (el.shadowRoot) {
            roots.push(el.shadowRoot);
            visit(el.shadowRoot);
          }
        }
      };
      if (scope.shadowRoot) {
        roots.push(scope.shadowRoot);
        visit(scope.shadowRoot);
      }
      visit(scope);
      return roots;
    }`;
const SELECTOR_ENGINES = {
  [SECRET_FIELDS]: `({
    queryAll(root, encoded) {
      const decoded = (${DECODED_SECRETS})(encoded);
      const invisible = /${INVISIBLE}/gu;
      const secrets = { test: (value) => decoded.test(value.replace(invisible, "")) };
      const found = [];
      const visit = (scope) => {
        for (const el of scope.querySelectorAll("*")) {
          if (el.matches("img, area, input[type=image i]")) {
            if (secrets.test(el.getAttribute("alt") ?? "")) found.push(el);
          } else if (el.matches("select")) {
            if ([...el.querySelectorAll("option, optgroup")].some((choice) => secrets.test(choice.label ?? ""))) found.push(el);
          } else if (el.matches("input, textarea, [contenteditable]")) {
            const value = el.isContentEditable ? String(el.textContent ?? "") : typeof el.value === "string" ? el.value : "";
            if (secrets.test(value) || secrets.test(el.getAttribute("placeholder") ?? "")) found.push(el);
          }
          if (el.shadowRoot) visit(el.shadowRoot);
        }
      };
      visit(root);
      return found;
    },
  })`,
  [FLAT_TEXT]: `({
    queryAll(root, encoded) {
      const secrets = (${DECODED_SECRETS})(encoded);
      const flatChildrenOf = ${FLAT_CHILDREN_OF};
      const flatTextOf = (${FLAT_TEXT_OF})(new Map());
      const shows = (node) => secrets.test(flatTextOf(node));
      const shadowRoots = (${SHADOW_ROOTS_UNDER})(root);
      const showsInvisible = () => {
        const texts = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
        for (let text = texts.nextNode(); text; text = texts.nextNode()) if (/${INVISIBLE}/u.test(text.data) && !text.parentElement?.closest("script, style, noscript")) return true;
        return false;
      };
      const hiddenShown = [...(document.head?.querySelectorAll("*") ?? []), ...document.querySelectorAll("script, style")].some((el) => el.checkVisibility());
      if (shadowRoots.length === 0 && !hiddenShown && !showsInvisible()) return [];
      return [root, ...shadowRoots]
        .flatMap((tree) => [...tree.querySelectorAll("*")])
        .filter((el) => (!document.head?.contains(el) || el.checkVisibility()) && shows(el) && !flatChildrenOf(el).some((child) => child.nodeType === Node.ELEMENT_NODE && shows(child)));
    },
  })`,
  [LINE_AROUND]: `({
    queryAll(root, mode) {
      const up = (el) => el.parentElement ?? el.parentNode?.host;
      const layoutUp = (node) => node.assignedSlot ?? up(node);
      const flatChildrenOf = ${FLAT_CHILDREN_OF};
      const shows = (el) => getComputedStyle(el).display === "contents" || el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true });
      let boxed = root;
      while (boxed && getComputedStyle(boxed).display === "contents") boxed = up(boxed);
      const anyShows = (scope) => [...scope.querySelectorAll("*")].some((el) => shows(el) || (el.shadowRoot !== null && anyShows(el.shadowRoot)));
      if (boxed && !shows(boxed) && !anyShows(root) && !(root.shadowRoot && anyShows(root.shadowRoot))) return [];
      const neverClips = new Set(["contents", "inline", "table-row", "table-row-group", "table-header-group", "table-footer-group", "table-column", "table-column-group"]);
      const style = getComputedStyle(root);
      const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2 || 0;
      const reach = root.getBoundingClientRect().height + 2 * line;
      const cuts = (overflow, margin) => overflow !== "visible" && !(overflow === "clip" && parseFloat(margin) !== 0);
      const clipOf = (node) => {
        const clip = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
        let escaping = false;
        for (let el = layoutUp(node); el && el !== document.body && el !== document.documentElement; el = layoutUp(el)) {
          const css = getComputedStyle(el);
          if (escaping && css.position !== "static" && css.display !== "contents") escaping = false;
          if (!escaping && !neverClips.has(css.display)) {
            const box = el.getBoundingClientRect();
            if (cuts(css.overflowX, css.overflowClipMargin)) {
              clip.left = Math.max(clip.left, box.left);
              clip.right = Math.min(clip.right, box.right);
            }
            if (cuts(css.overflowY, css.overflowClipMargin)) {
              clip.top = Math.max(clip.top, box.top);
              clip.bottom = Math.min(clip.bottom, box.bottom);
            }
          }
          if (css.position === "fixed") break;
          if (css.position === "absolute") escaping = true;
        }
        return clip;
      };
      let shown = null;
      const measure = (node) => {
        if (node.nodeType !== Node.TEXT_NODE) return flatChildrenOf(node).forEach(measure);
        if (!node.data.trim()) return;
        const text = document.createRange();
        text.selectNodeContents(node);
        const clip = clipOf(node);
        for (const box of text.getClientRects()) {
          if (box.width === 0 && box.height === 0) continue;
          const left = Math.max(box.left, clip.left), top = Math.max(box.top, clip.top), right = Math.min(box.right, clip.right), bottom = Math.min(box.bottom, clip.bottom);
          if (right < left || bottom < top) continue;
          shown = shown ? { left: Math.min(shown.left, left), top: Math.min(shown.top, top), right: Math.max(shown.right, right), bottom: Math.max(shown.bottom, bottom) } : { left, top, right, bottom };
        }
      };
      measure(root);
      if (!shown || shown.right <= shown.left || shown.bottom <= shown.top) return [];
      const covers = (el) => {
        const box = el.getBoundingClientRect();
        return box.left - 1 <= shown.left && box.top - 1 <= shown.top && box.right + 1 >= shown.right && box.bottom + 1 >= shown.bottom;
      };
      let widest = covers(root) ? root : null;
      for (let el = up(root); el; el = up(el)) {
        if (getComputedStyle(el).display === "contents") continue;
        if (widest && el.getBoundingClientRect().height > reach) break;
        if (covers(el)) widest = el;
      }
      if (mode === "uncovered") return widest ? [] : [root];
      return [widest ?? root];
    },
  })`,
  [MOVING]: `({
    queryAll(root) {
      const looksOnly = /^(opacity|color|background|boxShadow|textShadow|outline|border\\w*(Color|Radius)|fill|stroke|filter|visibility|caretColor|accentColor|textDecorationColor|textEmphasisColor|columnRuleColor)/;
      const movesOnlyItself = /^(transform|translate|rotate|scale|offset(Path|Distance|Rotate|Anchor|Position)|top|right|bottom|left|inset\\w*)$/;
      const keyframeFields = new Set(["offset", "computedOffset", "easing", "composite"]);
      const up = (el) => el.parentElement ?? el.parentNode?.host;
      const layoutUp = (node) => node.assignedSlot ?? up(node);
      const flatChildrenOf = ${FLAT_CHILDREN_OF};
      const flatTextOf = (${FLAT_TEXT_OF})(new Map());
      const shadowRootsUnder = ${SHADOW_ROOTS_UNDER};
      const drawsText = (target) => target === root || (!!target && flatTextOf(target).trim() !== "");
      const running = (animation) => animation.playState === "running" && animation.timeline instanceof DocumentTimeline && animation.effect?.getComputedTiming?.().progress != null;
      const propertiesOf = (animation) => (animation.effect?.getKeyframes?.() ?? []).flatMap((frame) => Object.keys(frame)).filter((key) => !keyframeFields.has(key));
      const everywhere = [...document.getAnimations(), ...shadowRootsUnder(document).flatMap((shadow) => shadow.getAnimations())];
      const inside = (target) => {
        for (let el = target; el; el = layoutUp(el)) if (el === root) return true;
        return false;
      };
      for (let el = root; el; el = layoutUp(el)) {
        const animations = el === root ? everywhere.filter((a) => a.effect?.target && inside(a.effect.target)) : el.getAnimations({ subtree: true }).filter((a) => a.effect?.target === el);
        for (const animation of animations) {
          const drawnOnly = animation.effect?.pseudoElement || (el === root && !drawsText(animation.effect?.target));
          if (!drawnOnly && running(animation) && propertiesOf(animation).some((key) => !looksOnly.test(key))) return [root];
        }
      }
      const paintsOnly = /^(clipPath|backdropFilter|zIndex|transformOrigin|perspective\\w*|mask\\w*|borderImage\\w*|textDecoration\\w*|textUnderline\\w*|objectPosition|objectFit|mixBlendMode|isolation|columnRule\\w*)$/;
      const relayouts = (key) => !looksOnly.test(key) && !movesOnlyItself.test(key) && !paintsOnly.test(key);
      const around = new Set();
      for (let el = root; el; el = layoutUp(el)) around.add(el);
      const outOfFlow = (el, pseudo) => /^(absolute|fixed)$/.test(getComputedStyle(el, pseudo).position);
      const canPush = (animation) => {
        const target = animation.effect?.target;
        if (!target || target.ownerSVGElement || (animation.effect.pseudoElement && outOfFlow(target, animation.effect.pseudoElement))) return false;
        for (let el = target; el && !around.has(el); el = layoutUp(el)) if (outOfFlow(el)) return false;
        return true;
      };
      return everywhere.some((animation) => running(animation) && propertiesOf(animation).some(relayouts) && canPush(animation)) ? [root] : [];
    },
  })`,
};
let enginesRegistered: Promise<unknown> | undefined;
const registerEngines = () =>
  (enginesRegistered ??= Promise.all(
    Object.entries(SELECTOR_ENGINES).map(([name, source]) =>
      selectors.register(name, source, { contentScript: true }).catch((err: unknown) => {
        if (!(err instanceof Error && /already registered/.test(err.message))) throw err;
      }),
    ),
  ));
const escapedForRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const CDP_TEXT_LIMIT = 10_000;
type DomNode = {
  nodeType: number;
  nodeName: string;
  nodeValue: string;
  backendNodeId: number;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: DomNode[];
  shadowRootType?: string;
  contentDocument?: DomNode;
  distributedNodes?: Array<{ backendNodeId: number }>;
};
const composedChildrenOf = (node: DomNode) => [...(node.children ?? []), ...(node.shadowRoots ?? [])];
const composedNodesOf = (node: DomNode): DomNode[] => [node, ...composedChildrenOf(node).flatMap(composedNodesOf)];
const nodesOfDocuments = (node: DomNode): DomNode[] => [node, ...[...composedChildrenOf(node), ...(node.contentDocument ? [node.contentDocument] : [])].flatMap(nodesOfDocuments)];
const isPasswordField = (node: DomNode) =>
  node.nodeName.toUpperCase() === "INPUT" && (node.attributes ?? []).some((name, i, all) => i % 2 === 0 && name.toLowerCase() === "type" && all[i + 1]?.toLowerCase() === "password");
function closedRootHides(root: DomNode, secrets: RegExp | null): boolean {
  const nodes = nodesOfDocuments(root);
  const closedRoots = nodes.filter((node) => node.shadowRootType === "closed");
  if (closedRoots.some((shadow) => composedNodesOf(shadow).some(isPasswordField))) return true;
  if (!secrets || closedRoots.length === 0) return false;
  const byId = new Map(nodes.map((node) => [node.backendNodeId, node]));
  const flatChildrenOf = (node: DomNode): DomNode[] =>
    node.distributedNodes?.length ? node.distributedNodes.flatMap((slotted) => byId.get(slotted.backendNodeId) ?? []) : node.shadowRoots?.length ? node.shadowRoots : (node.children ?? []);
  const everyMatch = new RegExp(secrets.source, "gi");
  const invisible = new RegExp(INVISIBLE, "gu");
  const readings = nodes.filter((node) => node.nodeType === 9).flatMap((document) => [{ document, blankShown: true }, { document, blankShown: false }]);
  return readings.some(({ document, blankShown }) => {
    let shown = "";
    const closedParts: Array<[number, number]> = [];
    const read = (node: DomNode, closed: boolean) => {
      if (node.nodeType === 3) {
        const text = blankShown || node.nodeValue.trim() ? node.nodeValue.replace(invisible, "") : "";
        if (closed) closedParts.push([shown.length, shown.length + text.length]);
        shown += text;
      } else if (!(closed ? /^HEAD$/i : /^(HEAD|SCRIPT|NOSCRIPT|STYLE)$/i).test(node.nodeName)) {
        for (const child of flatChildrenOf(node)) read(child, closed || child.shadowRootType === "closed");
      }
    };
    read(document, false);
    if (closedParts.length === 0) return false;
    everyMatch.lastIndex = 0;
    for (let match = everyMatch.exec(shown); match; match = everyMatch.exec(shown)) {
      const [start, end] = [match.index, match.index + match[0].length];
      if (closedParts.some(([from, to]) => from < end && start < to)) return true;
      everyMatch.lastIndex = match.index + 1;
    }
    return false;
  });
}
function fieldStateOf(el: any, mark: string) {
  return {
    marked: !!el && (el.hasAttribute?.(mark) || (el instanceof HTMLInputElement && el.type.toLowerCase() === "password")),
    value: !el ? "" : el.isContentEditable ? String(el.textContent ?? "") : typeof el.value === "string" ? el.value : "",
  };
}
const ACCOUNT_FORM = `(el) => {
  if (!(el instanceof HTMLInputElement) || el.type !== "password") return null;
  const textual = 'input:not([type=password]):not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button])';
  let root = el.form;
  if (!root) {
    root = el.parentElement;
    while (root && root !== document.body && !root.querySelector(textual)) root = root.parentElement;
  }
  const fields = [];
  for (const input of (root || document).querySelectorAll(textual)) {
    const type = (input.getAttribute("type") || "text").toLowerCase();
    if (input === el || !["text", "email", "tel", "search", "url"].includes(type) || input.disabled || input.getClientRects().length === 0) continue;
    const value = (input.value || "").trim();
    const autocomplete = (input.getAttribute("autocomplete") || "").toLowerCase();
    if (!value || value.length > 120 || /one-time-code|^cc-|password/.test(autocomplete)) continue;
    const label = (input.labels && input.labels[0] && input.labels[0].textContent) || input.getAttribute("aria-label") || input.getAttribute("placeholder") || input.name || input.id || type;
    fields.push({ label: String(label).replace(/\\s+/g, " ").trim(), value, type, autocomplete, name: input.name || "" });
  }
  return { fields: fields.slice(0, 8) };
}`;
const CLOSED = /Target page, context or browser has been closed|Browser has been closed/;
const INTERRUPTED = /is interrupted by another navigation/;
const DEEPEST_ACTIVE = `(() => {
  let el = document.activeElement;
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  return el;
})()`;

type FieldState = { marked: boolean; value: string };

function keptFrom(value: string, typed: string): boolean {
  let at = 0;
  for (const c of typed) if (c === value[at]) at++;
  return at === value.length;
}

function within<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([work, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms).unref())]);
}

async function focusIsOnSecretIn(frame: Frame, filled: ElementHandle[], holdsSecret: (value: string) => boolean, depth = 0): Promise<boolean> {
  if (depth > 10) return true;
  const active = (await frame.evaluateHandle(DEEPEST_ACTIVE)).asElement() as ElementHandle | null;
  if (!active) return false;
  const here: ElementHandle[] = [];
  for (const h of filled) if ((await h.ownerFrame().catch(() => null)) === frame) here.push(h);
  const held = await active.evaluate((el: unknown, others: unknown[]) => others.includes(el), here);
  const field = (await active.evaluate(fieldStateOf, SECRET_MARK).catch(() => null)) as FieldState | null;
  if (held || !field || field.marked || holdsSecret(field.value)) return true;
  for (const child of frame.childFrames()) {
    const owner = await child.frameElement().catch(() => null);
    if (owner && (await owner.evaluate((a: unknown, b: unknown) => a === b, active))) return focusIsOnSecretIn(child, filled, holdsSecret, depth + 1);
  }
  return false;
}

export interface Screenshot {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: "image/png";
}

export interface Browser {
  tools: ToolSet;
  fillField(ref: string, text: string, kind: FieldKind): Promise<string>;
  accountForm?(passwordRef: string): Promise<AccountFormRead | null>;
  screenshot(): Promise<Screenshot | null>;
  pageUrl(): string | null;
  botProtection?(): BotProtection | null;
  captcha?(): BotProtection | null;
  close(): Promise<void>;
}

type McpResult = { content?: Array<{ type: string; text?: string }>; isError?: boolean };

const internalCall = { toolCallId: "internal", messages: [], context: {} };

const LOOKUP_TIMEOUT_MS = 2_000;

async function isLocalOrigin(origin: string): Promise<boolean> {
  try {
    const resolving = lookup(new URL(origin).hostname.replace(/^\[|\]$/g, ""), { all: true });
    const addresses = await Promise.race([resolving, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), LOOKUP_TIMEOUT_MS).unref())]);
    const local = blockedAddresses();
    return addresses.some(({ address, family }) => isBlockedAddress(address, family, local));
  } catch {
    return false;
  }
}

function originOf(url: string): string | null {
  try {
    const origin = new URL(url).origin;
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}

const NOT_THE_ENVIRONMENT = new Set(["net::ERR_ABORTED", "net::ERR_BLOCKED_BY_CLIENT"]);
const BROWSER_CAUSE = /net::ERR_[A-Z0-9_]+/;
const MAX_CAUSE = 100;
const SOCKET_FAILURE = "WebSocket connection to ";
const URL_IN_TEXT = /\b(?:wss?|https?):\/\/[^\s'"]+/;
const MAX_BROWSER_FAILURES = 20;
const ENVIRONMENT_CAUSE = /^net::ERR_(BLOCKED_BY_(LOCAL|PRIVATE)_NETWORK_ACCESS_CHECKS|INTERNET_DISCONNECTED|ADDRESS_UNREACHABLE|TUNNEL_CONNECTION_FAILED|PROXY_[A-Z0-9_]+)$/;

export function browserFailure(text: string, fallbackUrl: string): { url: string; cause: string } | null {
  const cause = BROWSER_CAUSE.exec(text)?.[0];
  if (!cause || cause.length > MAX_CAUSE || NOT_THE_ENVIRONMENT.has(cause)) return null;
  const url = URL_IN_TEXT.exec(text)?.[0] ?? fallbackUrl;
  return originOf(url.replace(/^ws(s?):/, "http$1:")) ? { url, cause } : null;
}

export function browserFailureNote(failures: Array<{ origin: string; cause: string }>): string {
  const lines = (list: typeof failures) => list.map(({ origin, cause }) => `- ${origin}: ${cause}`).join("\n");
  const environment = failures.filter((f) => ENVIRONMENT_CAUSE.test(f.cause));
  const other = failures.filter((f) => !ENVIRONMENT_CAUSE.test(f.cause));
  const parts = ["### Browser could not load\nThe browser itself failed to load requests, so parts of the page that depend on them may be missing or not respond."];
  if (environment.length > 0) parts.push(`These failed because of the test environment, not the product:\n${lines(environment)}\nDo not report what follows from them as a defect. If a goal cannot go on without them, mark the goal as failed with a note naming the error.`);
  if (other.length > 0) parts.push(`These failed, and the cause may be the product or where it runs:\n${lines(other)}\nIf you report something that follows from them, name the error in what you observed.`);
  return parts.join("\n");
}

function textOf(result: unknown): string {
  return ((result as McpResult)?.content ?? []).map((c) => c.text ?? "").join("\n");
}

const SNAPSHOT_ENTRY = /^(\s*)- ('(?:[^'\n]|'')*'|[^'\n][^\n]*?)(?:: (.*)|(:))?$/;

function withFieldValuesMasked<T>(value: T, values: Set<string>): T {
  if (values.size === 0) return value;
  const normal = asShown;
  const wanted = new Set([...values].map(normal));
  const unquoted = (s: string) => (/^'.*'$/.test(s) ? s.slice(1, -1).replace(/''/g, "'") : /^".*"$/.test(s) ? s.slice(1, -1).replace(/\\(.)/g, "$1") : s);
  const holds = (shown: string) => wanted.has(normal(shown)) || wanted.has(normal(unquoted(shown)));
  const maskFields = (text: string) => {
    let field: number | null = null;
    return text.split("\n").map((line) => {
      const entry = SNAPSHOT_ENTRY.exec(line);
      if (!entry) return line;
      const [, indent = "", key = "", inline, children] = entry;
      if (field !== null && indent.length <= field) field = null;
      if (field !== null) return indent.length === field + 2 && key === "text" && inline !== undefined && holds(inline) ? `${indent}- text: ${MASK}` : line;
      if (!/^(textbox|searchbox|combobox|spinbutton)\b/.test(unquoted(key))) return line;
      if (children) field = indent.length;
      return inline !== undefined && holds(inline) ? `${indent}- ${key}: ${MASK}` : line;
    }).join("\n");
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return maskFields(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

function evaluatedValue(result: unknown): unknown {
  const match = /### Result\n([\s\S]*?)(?:\n###|$)/.exec(textOf(result));
  if (!match) return undefined;
  let value: unknown = match[1]!.trim();
  for (let i = 0; i < 2 && typeof value === "string"; i++) {
    try {
      value = JSON.parse(value);
    } catch {
      break;
    }
  }
  return value;
}

function withoutFileParameters(t: Tool): Tool {
  const schema = (t.inputSchema as { jsonSchema?: { properties?: Record<string, unknown>; required?: string[] } }).jsonSchema;
  if (!schema?.properties) return t;
  const properties = Object.fromEntries(Object.entries(schema.properties).filter(([k]) => !FILE_PARAMETERS.includes(k)));
  return { ...t, inputSchema: jsonSchema({ ...schema, properties, required: (schema.required ?? []).filter((r) => !FILE_PARAMETERS.includes(r)) }) } as Tool;
}

const BROWSER_ENV = /^(PATH|HOME|TMPDIR|TMP|TEMP|LANG|LANGUAGE|LC_[A-Z_]+|TZ|XDG_[A-Z_]+|FONTCONFIG_(FILE|PATH)|DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|DBUS_SESSION_BUS_ADDRESS|SYSTEMROOT|SYSTEMDRIVE|WINDIR|HOMEDRIVE|HOMEPATH|USERNAME|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|ALLUSERSPROFILE|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMW6432|COMMONPROGRAMFILES|COMSPEC|PATHEXT|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i;
const PROXY_ENV = /^(HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY|AUTO_PROXY|SOCKS_SERVER|SOCKS_VERSION)$/i;

export function browserEnv(env: NodeJS.ProcessEnv, { proxied }: { proxied: boolean }): Record<string, string> {
  const kept = (name: string) => BROWSER_ENV.test(name) || (!proxied && PROXY_ENV.test(name));
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined && kept(entry[0])));
}

export async function openBrowser(opts: {
  allowedOrigins: string[];
  httpCredentials?: { username: string; password: string };
  extraHeaders?: Record<string, string>;
  secretHeaders?: Record<string, string>;
  storageState?: string;
  outputDir: string;
  scrubber: SecretScrubber;
  onBlocked: (url: string, cause?: string) => void;
  proxy?: { server: string };
  executablePath?: string;
  downloadsPath?: string;
  headless?: boolean;
  survivesSignals?: boolean;
  maskCheckMs?: number;
  filledReadMs?: number;
  actionGapMs?: number;
  quietMs?: number;
  settleMs?: number;
}): Promise<Browser> {
  const allowed = new Set(opts.allowedOrigins.map((o) => new URL(o).origin));
  const isAllowed = (url: string) => {
    const origin = originOf(url.replace(/^ws(s?):/, "http$1:"));
    return origin !== null && allowed.has(origin);
  };
  const reportedOrigins = new Set<string>();
  const report = (url: string) => {
    const key = originOf(url.replace(/^ws(s?):/, "http$1:")) ?? url;
    if (reportedOrigins.has(key)) return;
    reportedOrigins.add(key);
    opts.onBlocked(url);
  };
  let blockedNavigation: string | null = null;
  const failedKeys = new Set<string>();
  let untold: Array<{ origin: string; cause: string }> = [];
  const failed = (found: { url: string; cause: string } | null) => {
    if (!found || !isAllowed(found.url)) return;
    const origin = originOf(found.url.replace(/^ws(s?):/, "http$1:"))!;
    const key = `${origin} ${found.cause}`;
    if (failedKeys.has(key) || failedKeys.size >= MAX_BROWSER_FAILURES) return;
    failedKeys.add(key);
    untold.push({ origin, cause: found.cause });
    opts.onBlocked(found.url, found.cause);
  };

  await registerEngines();
  const chrome = await chromium.launch({ headless: opts.headless ?? true, executablePath: opts.executablePath, downloadsPath: opts.downloadsPath, env: browserEnv(process.env, { proxied: Boolean(opts.proxy) }), proxy: opts.proxy, args: opts.proxy ? ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"] : [], handleSIGTERM: !opts.survivesSignals, handleSIGINT: !opts.survivesSignals, handleSIGHUP: !opts.survivesSignals });
  let disconnected = false;
  chrome.on("disconnected", () => (disconnected = true));
  try {
    const context = await chrome.newContext({
      httpCredentials: opts.httpCredentials,
      extraHTTPHeaders: { ...opts.extraHeaders, ...opts.secretHeaders },
      storageState: opts.storageState,
      serviceWorkers: "block",
    });
    // Chromium cannot tell the address space of a document served by route.fulfill, treats it as public, and blocks its calls to local addresses.
    const localOrigins = (await Promise.all([...allowed].map(async (o) => ((await isLocalOrigin(o)) ? o : null)))).filter((o) => o !== null);
    for (const localOrigin of localOrigins) await context.grantPermissions(["local-network-access"], { origin: localOrigin });
    const blockedCaptchas = new Set<string>();
    const block = (route: Route, url: string) => {
      report(url);
      const vendor = captchaVendor(url);
      if (vendor) blockedCaptchas.add(vendor);
      if (route.request().isNavigationRequest() && route.request().frame().parentFrame() === null) blockedNavigation = url;
      return route.abort("blockedbyclient");
    };
    await context.addInitScript(STRIP_SPECULATION);
    const refusedKey = `__${randomUUID()}`;
    await context.addInitScript(keepRefusedFields(refusedKey));
    let sentWithCaptcha: BotProtection | null = null;
    let refusedDocument = false;
    const captchaBinding = `__${randomUUID()}`;
    await context.exposeBinding(captchaBinding, (_source, vendor: unknown, url: unknown) => {
      if (typeof vendor === "string" && typeof url === "string" && blockedCaptchas.has(vendor)) sentWithCaptcha = { vendor, url: url.slice(0, MAX_URL), kind: "captcha" };
    });
    await context.addInitScript(reportCaptchaForms(captchaBinding));
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = request.url();
      if (!isAllowed(url)) return block(route, url);
      try {
        if (!request.isNavigationRequest()) return await route.continue();
        const response = await route.fetch({ maxRedirects: 0 });
        const location = response.headers()["location"];
        if (response.status() >= 300 && response.status() < 400 && location) {
          const next = new URL(location, url).href;
          if (!isAllowed(next)) return block(route, next);
        }
        const headers = Object.fromEntries(Object.entries(response.headers()).filter(([k]) => k.toLowerCase() !== "speculation-rules"));
        return await route.fulfill({ response, headers });
      } catch {
        return route.abort("failed").catch(() => undefined);
      }
    });
    await context.routeWebSocket(/.*/, (ws) => {
      if (isAllowed(ws.url())) return ws.connectToServer();
      report(ws.url());
      return ws.close();
    });

    const server = await createConnection({ snapshot: { mode: "none" }, codegen: "none", outputDir: opts.outputDir }, async () => context);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    await server.connect(serverT);
    const mcp = await createMCPClient({ transport: clientT });
    const all = await mcp.tools();

    const evaluate = all.browser_evaluate?.execute;
    const type = all.browser_type!.execute!;
    if (!evaluate) throw new Error("Playwright MCP no longer provides browser_evaluate");
    const fieldState = `(el) => (${fieldStateOf.toString()})(el, ${JSON.stringify(SECRET_MARK)})`;
    const refused = (text: string) => ({ content: [{ type: "text", text: `### Error\n${text}` }], isError: true });
    const probe = async (args: Record<string, unknown>) => evaluatedValue((await evaluate(args, internalCall)) as McpResult);

    const actionGapMs = opts.actionGapMs ?? MIN_ACTION_GAP_MS;
    let lastActionAt = -Infinity;
    let actions: Promise<unknown> = Promise.resolve();
    const paced = <T>(act: () => Promise<T>): Promise<T> => {
      const turn = actions.then(async () => {
        const wait = lastActionAt + actionGapMs - Date.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        try {
          return await act();
        } finally {
          lastActionAt = Date.now();
        }
      });
      actions = turn.catch(() => undefined);
      return turn;
    };

    const typedSecrets = new Set<string>();
    const typedPasswords = new Set<string>();
    const holdsSecret = (value: string) => [...typedSecrets].some((secret) => value.includes(secret));
    const dialogs = new Set<Dialog>();
    const onNextDialog = new Set<(dialog: Dialog) => void>();
    const openDialogs = new Map<Dialog, Page>();
    const actingPage = () => context.pages()[0];
    let challenge: BotProtection | null = null;
    let mitigated: string | null = null;
    context.on("response", (response) => {
      if (response.request().resourceType() === "document" && response.status() >= 400) refusedDocument = true;
      if (response.headers()["cf-mitigated"] === "challenge" && response.request().resourceType() !== "document") mitigated = response.url();
    });
    const detect = async (): Promise<string | null> => {
      const page = actingPage();
      if (!page || disconnected || dialogOnActingPage() || page.url() === "about:blank") return null;
      const signals = await within(page.evaluate<PageSignals>(`(${COLLECT_PAGE_SIGNALS})()`).catch(() => null), BOT_CHECK_MS, null);
      return signals ? botProtection(signals) : null;
    };
    const checkBotProtection = async (): Promise<{ found: string | null; cleared: string | null }> => {
      const first = await detect();
      let found = first;
      for (let waited = 0; found && waited < BOT_SETTLE_MS; waited += BOT_SETTLE_STEP_MS) {
        await new Promise((resolve) => setTimeout(resolve, BOT_SETTLE_STEP_MS));
        found = await detect();
      }
      let at = found ? (actingPage()?.url() ?? null) : null;
      if (!found && mitigated) {
        found = "Cloudflare";
        at = mitigated;
      }
      challenge = found && at ? { vendor: found, url: at.slice(0, MAX_URL) } : null;
      return { found, cleared: first && !found ? first : null };
    };
    const captchaHeldBack = async (): Promise<BotProtection | null> => {
      const sent = sentWithCaptcha;
      const page = actingPage();
      if (!sent || !page || dialogOnActingPage()) return null;
      await settled(page);
      if (refusedDocument) return sent;
      const stillThere = await within(page.evaluate<boolean>(`(${HOLDS_CAPTCHA})(${JSON.stringify(sent.vendor)})`).catch(() => false), BOT_CHECK_MS, false);
      return stillThere ? sent : null;
    };
    let heldBack: BotProtection | null = null;
    const inFlight = new Map<Page, Map<object, Frame>>();
    const frameOf = (request: { frame(): Frame }): Frame | null => {
      try {
        return request.frame();
      } catch {
        return null;
      }
    };
    context.on("request", (request) => {
      const frame = frameOf(request);
      const page = frame?.page();
      if (!frame || !page || page.isClosed()) return;
      const pending = inFlight.get(page) ?? new Map<object, Frame>();
      if (request.isNavigationRequest()) {
        for (const [earlier, on] of pending) if (on === frame) pending.delete(earlier);
      } else if (APP_REQUESTS.has(request.resourceType())) pending.set(request, frame);
      inFlight.set(page, pending);
    });
    const done = (request: { frame(): Frame }) => {
      const page = frameOf(request)?.page();
      if (page) inFlight.get(page)?.delete(request);
    };
    const pendingOn = (page: Page) => {
      const pending = inFlight.get(page);
      if (!pending) return 0;
      for (const [request, frame] of pending) if (frame.isDetached()) pending.delete(request);
      return pending.size;
    };
    context.on("requestfinished", done);
    context.on("requestfailed", (request) => {
      done(request);
      failed(browserFailure(request.failure()?.errorText ?? "", request.url()));
    });
    context.on("console", (message) => {
      if (message.type() === "error" && message.text().startsWith(SOCKET_FAILURE)) failed(browserFailure(message.text(), message.location().url));
    });
    const settled = async (page: Page | undefined) => {
      if (!page) return;
      const quietMs = opts.quietMs ?? QUIET_MS;
      const until = Date.now() + (opts.settleMs ?? SETTLE_MS);
      let quietSince = pendingOn(page) === 0 ? Date.now() : Infinity;
      while (Date.now() < until && !page.isClosed() && !disconnected) {
        if (pendingOn(page) > 0) quietSince = Infinity;
        else if (quietSince === Infinity) quietSince = Date.now();
        else if (Date.now() - quietSince >= quietMs) return;
        await new Promise((resolve) => setTimeout(resolve, SETTLE_STEP_MS));
      }
    };
    const dialogOnActingPage = () => [...openDialogs].filter(([, page]) => page === actingPage()).at(-1)?.[0];
    const shownValidation = async (): Promise<ShownValidation | null> => {
      const page = actingPage();
      if (!page || disconnected || dialogOnActingPage()) return null;
      const read = (frame: Frame) => within(frame.evaluate<ShownValidation | null>(`(${SHOWN_VALIDATION})(${JSON.stringify(refusedKey)})`).catch(() => null), HANDLE_READ_MS, null);
      const loaded = page.frames().filter((frame) => !frame.isDetached() && /^https?:/.test(frame.url()));
      return (await Promise.all(loaded.map(read))).find((shown) => shown !== null) ?? null;
    };
    const modalState = (dialog: Dialog) => `### Modal state\n- ${dialogLine(dialog)}: can be handled by browser_handle_dialog`;
    context.on("page", (page) => {
      page.on("dialog", (dialog) => {
        if (page !== actingPage()) return void (dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss()).catch(() => {});
        dialogs.add(dialog);
        openDialogs.set(dialog, page);
        for (const notify of onNextDialog) notify(dialog);
      });
      page.on("dialogclosed", (dialog) => openDialogs.delete(dialog));
      page.on("close", () => {
        inFlight.delete(page);
        for (const [dialog, on] of openDialogs) if (on === page) openDialogs.delete(dialog);
      });
    });
    let filled: ElementHandle[] = [];
    const valuesBeforeTyping = new WeakMap<ElementHandle, string>();
    const liveFilled = async () => {
      const alive = await Promise.all(filled.map((h) => within(h.evaluate(() => true).catch(() => false), HANDLE_READ_MS, true)));
      filled = filled.filter((_, i) => alive[i]);
      return filled;
    };
    const readValue = (h: ElementHandle): Promise<string | null> => h.inputValue({ timeout: Math.max(1, opts.filledReadMs ?? FILLED_READ_MS) }).catch((err: unknown) => (FIELD_GONE.test(String(err)) ? "" : null));
    const keepSecret = (value: string) => {
      typedSecrets.add(value);
      opts.scrubber.add(value);
    };
    const keptFromPage = new Set<string>();
    let longFormsKept = 0;
    const scrubWithFilledValues = async <T>(result: T): Promise<T> => {
      const live = new SecretScrubber();
      let longFormsLive = 0;
      const heldInFields = new Set(typedPasswords);
      const fields = await liveFilled();
      if (dialogOnActingPage() && fields.length > 0) return refused(WITHHELD_FOR_DIALOG) as T;
      const values = await within(Promise.all(fields.map(readValue)), opts.filledReadMs ?? FILLED_READ_MS, null);
      if (values === null || values.includes(null)) return refused(WITHHELD_UNREAD) as T;
      for (const [i, h] of fields.entries()) {
        const value = values[i]!;
        if (value === valuesBeforeTyping.get(h)) continue;
        if (value.length > MAX_HELD_VALUE) return refused(WITHHELD_TOO_LONG) as T;
        if (value) heldInFields.add(value);
        if (value.length < MIN_SECRET_LENGTH || keptFromPage.has(value)) continue;
        const longForms = typedPasswords.has(value) ? 0 : longFormsOf(value);
        longFormsLive += longForms;
        if (longFormsKept + longFormsLive > MAX_LONG_FORMS_FROM_PAGE) return refused(WITHHELD_TOO_LONG) as T;
        live.add(value);
        if (![...typedPasswords].some((typed) => typed.length >= MIN_SECRET_LENGTH && (keptFrom(value, typed) || keptFrom(typed, value)))) continue;
        if (!typedPasswords.has(value)) {
          if (keptFromPage.size >= MAX_KEPT_FROM_PAGE) return refused(WITHHELD_TOO_LONG) as T;
          keptFromPage.add(value);
          longFormsKept += longForms;
        }
        keepSecret(value);
      }
      return withFieldValuesMasked(live.scrub(opts.scrubber.scrub(result)), heldInFields);
    };
    const focusCheck = async () => {
      const page = actingPage();
      if (!page) return false;
      return focusIsOnSecretIn(page.mainFrame(), await liveFilled(), holdsSecret).catch(() => true);
    };
    const focusIsOnSecret = async () => {
      const verdict = await Promise.race([focusCheck(), new Promise<"slow">((r) => setTimeout(() => r("slow"), FOCUS_CHECK_MS))]);
      if (verdict !== "slow") return verdict;
      return !dialogOnActingPage();
    };
    const secretsOnPage = async () => {
      const filledValues = [];
      for (const h of await liveFilled()) {
        const value = await readValue(h);
        if (value === null) throw new Error("a field Trawler typed a password into could not be read");
        if (value === valuesBeforeTyping.get(h)) continue;
        if (value.length > MAX_HELD_VALUE) throw new Error("a field Trawler typed a password into holds a value too long to check");
        if (value.length >= MIN_SECRET_LENGTH) filledValues.push(value);
      }
      const needles = [...new Set([...opts.scrubber.browserNeedles(), ...typedSecrets, ...filledValues].map((n) => n.replace(new RegExp(INVISIBLE, "gu"), "").trim()))].filter((n) => n.length >= MIN_SECRET_LENGTH).sort((a, b) => b.length - a.length);
      return needles.length > 0 ? new RegExp(needles.map((n) => escapedForRegExp(n).replace(/\s+/g, "\\s+")).join("|"), "i") : null;
    };
    const secretsIn = (frame: Frame, secrets: RegExp | null) => {
      const passwords = frame.locator(`input[type=password i], [${SECRET_MARK}]`);
      if (!secrets) return { passwords, text: null, fields: null };
      const encoded = Buffer.from(secrets.source).toString("base64");
      return { passwords, text: frame.getByText(secrets).or(frame.locator(`${FLAT_TEXT}=${encoded}`)), fields: frame.locator(`${SECRET_FIELDS}=${encoded}`) };
    };
    const masksIn = (frame: Frame, secrets: RegExp | null) => {
      const { passwords, text, fields } = secretsIn(frame, secrets);
      return text && fields ? [passwords, text.locator(`${LINE_AROUND}=line`), fields] : [passwords];
    };
    const anyIn = async (locators: Locator[]) => (await Promise.all(locators.map((l) => l.count()))).some((n) => n > 0);
    const frameMovedAround = async (frame: Frame) => {
      for (let child = frame, parent = frame.parentFrame(); parent; child = parent, parent = parent.parentFrame()) {
        const owner = await child.frameElement();
        try {
          const moving = await owner.$(`${MOVING}=1`);
          await moving?.dispose();
          if (moving) return true;
        } finally {
          await owner.dispose();
        }
      }
      return false;
    };
    const hiddenInClosedRoot = async (page: Page, secrets: RegExp | null) => {
      for (const target of [page, ...page.frames().filter((frame) => frame !== page.mainFrame())]) {
        const session = await context.newCDPSession(target).catch((err: unknown) => {
          if (target !== page && /does not have a separate CDP session/.test(String(err))) return null;
          throw err;
        });
        if (!session) continue;
        try {
          await session.send("DOM.enable", { includeWhitespace: "all" });
          const { root } = (await session.send("DOM.getDocument", { depth: -1, pierce: true })) as { root: DomNode };
          const nodes = nodesOfDocuments(root);
          if (!nodes.some((node) => node.shadowRootType === "closed")) continue;
          for (const node of nodes.filter((n) => n.nodeType === 3 && n.nodeValue.length > CDP_TEXT_LIMIT && n.nodeValue.endsWith("\u2026"))) {
            const { outerHTML } = await session.send("DOM.getOuterHTML", { backendNodeId: node.backendNodeId });
            node.nodeValue = outerHTML.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, "\u00a0").replace(/&amp;/g, "&");
          }
          if (closedRootHides(root, secrets)) return true;
        } finally {
          await session.detach().catch(() => undefined);
        }
      }
      return false;
    };
    const capture = async (page: Page): Promise<Screenshot | null> => {
      const frames = page.frames();
      const { mask, placed, uncovered, moving, hidden } = await inTime(async () => {
        const secrets = await secretsOnPage();
        const mask = frames.flatMap((frame) => masksIn(frame, secrets));
        const shown = frames.map((frame) => secretsIn(frame, secrets));
        const bearing = shown.map(({ passwords, text, fields }) => [passwords, text, fields].filter((l): l is Locator => l !== null));
        const uncovered = await anyIn(shown.flatMap(({ text }) => (text ? [text.locator(`${LINE_AROUND}=uncovered`)] : [])));
        const moving =
          (await anyIn(bearing.flat().map((l) => l.locator(`${MOVING}=1`)))) ||
          (await Promise.all(frames.map(async (frame, i) => frame.parentFrame() !== null && (await anyIn(bearing[i]!)) && (await frameMovedAround(frame))))).some(Boolean);
        const hidden = await hiddenInClosedRoot(page, secrets);
        return { mask, placed: await steadyBoxesOf(mask), uncovered, moving, hidden };
      });
      if (uncovered || moving || hidden || placed === null) return null;
      const bytes = await page.screenshot({ type: "png", mask, maskColor: MASK_COLOR, caret: "hide", scale: "css", timeout: SCREENSHOT_MS });
      const unmoved = (await inTime(() => boxesOf(mask))) === placed;
      const sameFrames = page.frames().length === frames.length && page.frames().every((frame, i) => frame === frames[i]);
      return unmoved && sameFrames && bytes.byteLength <= MAX_ARTIFACT_BYTES ? { bytes: new Uint8Array(bytes), contentType: "image/png" } : null;
    };
    const steadyBoxesOf = async (mask: Locator[]) => {
      const first = await boxesOf(mask);
      await new Promise((resolve) => setTimeout(resolve, STEADY_MS));
      return (await boxesOf(mask)) === first ? first : null;
    };
    const boxOf = async (element: ElementHandle) => {
      try {
        return JSON.stringify(await element.boundingBox());
      } finally {
        await element.dispose();
      }
    };
    const boxesOf = async (mask: Locator[]) => (await Promise.all(mask.map(async (m) => (await Promise.all((await m.elementHandles()).map(boxOf))).join(" ")))).join("|");
    const inTime = async <T>(work: () => Promise<T>): Promise<T> => {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("the page did not answer in time to be masked")), opts.maskCheckMs ?? MASK_CHECK_MS)));
      try {
        return await Promise.race([work(), late]);
      } finally {
        clearTimeout(timer);
      }
    };
    const findMarked = async (mark: string) => {
      for (const page of context.pages()) {
        for (const frame of page.frames()) {
          const found = await frame.$(`[${SECRET_MARK}="${mark}"]`).catch(() => null);
          if (found) return found;
        }
      }
      return null;
    };

    const tools: ToolSet = {};
    for (const name of BROWSER_TOOLS) {
      const t = all[name];
      if (!t?.execute) throw new Error(`Playwright MCP no longer provides ${name}`);
      const execute = t.execute;
      const run: NonNullable<Tool["execute"]> = async (input, options) => {
        if (disconnected) throw new Error("the browser has closed");
        const safeInput = Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([k]) => !FILE_PARAMETERS.includes(k)));
        if (name === "browser_press_key" && !KEYS_SAFE_ON_SECRETS.has(String(safeInput.key)) && (await focusIsOnSecret())) {
          return refused("Keys cannot be pressed while a password field has focus. Click somewhere else first.");
        }
        if (EDITS_FIELDS.has(name) && typeof safeInput.target === "string") {
          const field = (await probe({ element: "field", target: safeInput.target, function: fieldState })) as Partial<FieldState> | undefined;
          if (field?.marked === true || (typeof field?.value === "string" && holdsSecret(field.value))) return refused("Password fields can only be filled with sign_in or type_own_password.");
        }
        if (name === "browser_navigate") {
          const url = typeof safeInput.url === "string" ? safeInput.url : "";
          if (!/^https?:\/\//i.test(url) || !isAllowed(url)) {
            return { content: [{ type: "text", text: `### Error\nOnly http(s) addresses on the allowed origins can be opened: ${[...allowed].join(", ")}` }], isError: true };
          }
        }
        const waiting = name === "browser_handle_dialog" ? undefined : dialogOnActingPage();
        if (waiting) {
          return scrubWithFilledValues({ content: [{ type: "text", text: `### Error\nError: Tool "${name}" does not handle the modal state.\n${modalState(waiting)}` }], isError: true });
        }
        const maySendAForm = name === "browser_click" || (name === "browser_press_key" && SENDS_A_FORM.test(String(safeInput.key))) || (name === "browser_type" && safeInput.submit === true);
        if (maySendAForm) await shownValidation();
        blockedNavigation = null;
        mitigated = null;
        sentWithCaptcha = null;
        refusedDocument = false;
        if (name === "browser_snapshot" && !dialogOnActingPage()) await settled(actingPage());
        const untilADialog = async () => {
          const running = Promise.resolve(execute(safeInput, options)) as Promise<McpResult>;
          running.catch(() => {});
          let notify: ((dialog: Dialog) => void) | undefined;
          const heldByDialog = new Promise<McpResult>((resolve) => {
            notify = (dialog) => setTimeout(() => resolve({ content: [{ type: "text", text: modalState(dialog) }] }), DIALOG_GRACE_MS);
            onNextDialog.add(notify);
          });
          return Promise.race([running, heldByDialog]).finally(() => onNextDialog.delete(notify!));
        };
        let result = await untilADialog();
        if (name === "browser_navigate" && result?.isError && INTERRUPTED.test(textOf(result)) && !dialogOnActingPage()) result = await untilADialog();
        if (result?.isError && CLOSED.test(textOf(result))) throw new Error("the browser has closed");
        if (!result?.isError && !textOf(result).trim()) result.content = [{ type: "text", text: "Done. Call browser_snapshot to see the page." }];
        result.content = result.content?.map((part) => (typeof part.text === "string" ? { ...part, text: part.text.replace(SILENT_LEAVE_PROMPT, `[${LEAVE_PROMPT}]`) } : part));
        const refusedByBrowser = maySendAForm ? await shownValidation() : null;
        if (refusedByBrowser) result.content = [...(result.content ?? []), { type: "text", text: validationNote(refusedByBrowser) }];
        if (blockedNavigation) {
          result.content = [...(result.content ?? []), { type: "text", text: `### Blocked\n${blockedNavigation} is outside the allowed origins, so the browser did not open it. Go back or navigate to an allowed page.` }];
        }
        if (untold.length > 0) {
          result.content = [...(result.content ?? []), { type: "text", text: browserFailureNote(untold) }];
          untold = [];
        }
        heldBack = await captchaHeldBack();
        const { found, cleared } = await checkBotProtection();
        if (found) result.content = [...(result.content ?? []), { type: "text", text: botProtectionNote(found) }];
        else if (cleared) result.content = [...(result.content ?? []), { type: "text", text: clearedNote(cleared) }];
        return scrubWithFilledValues(result);
      };
      tools[name] = {
        ...withoutFileParameters(t),
        execute: (input, options) => (UNPACED.has(name) ? run(input, options) : paced(() => run(input, options))),
      };
    }

    return {
      tools,
      fillField(ref, text, kind) {
        return paced(async () => {
          const failure = (result: McpResult) => {
            const detail = opts.scrubber.scrub(textOf(result));
            return `failed: ${kind === "password" && text.length < MIN_SECRET_LENGTH ? detail.split("\nCall log:")[0]! : detail}`;
          };
          if (kind === "password") {
            const mark = randomUUID();
            const raw = (await evaluate(
              { element: "credential field", target: ref, function: `(el) => ({ type: el instanceof HTMLInputElement ? el.type : null, maxLength: el instanceof HTMLInputElement ? el.maxLength : null, origin: location.origin, marked: el instanceof HTMLInputElement && el.type === "password" && (el.setAttribute("${SECRET_MARK}", "${mark}"), true) })` },
              internalCall,
            )) as McpResult;
            if (raw?.isError) return `failed: ${opts.scrubber.scrub(textOf(raw))}`;
            const probe = evaluatedValue(raw) as { type?: unknown; maxLength?: unknown; origin?: unknown } | undefined;
            if (typeof probe?.origin !== "string" || !isAllowed(probe.origin)) return "failed: the page is not an allowed origin, so the password was not typed";
            if (probe.type !== "password") return "failed: the target is not a password field, so the password was not typed";
            const limit = typeof probe.maxLength === "number" && probe.maxLength >= 0 ? probe.maxLength : undefined;
            if (limit !== undefined && limit < text.length && limit < MIN_SECRET_LENGTH) return `failed: the field takes at most ${limit} characters, ${text.length < MIN_SECRET_LENGTH ? "fewer than the password has" : "too few to keep a password hidden"}, so nothing was typed`;
            if (limit !== undefined && limit < text.length) keepSecret(text.slice(0, limit));
            const field = await findMarked(mark);
            if (!field) return "failed: the password field could not be found again, so the password was not typed";
            valuesBeforeTyping.set(field, await within(field.inputValue({ timeout: HANDLE_READ_MS }).catch(() => ""), HANDLE_READ_MS, ""));
            filled = [...filled, field].slice(-MAX_HELD_FIELDS);
          }
          const out = (await type({ target: ref, element: kind === "password" ? "password field" : "username field", text }, internalCall)) as McpResult;
          if (kind === "password") {
            if (text.length >= MIN_SECRET_LENGTH) typedSecrets.add(text);
            typedPasswords.add(text);
            const held = filled.at(-1);
            if (held) {
              const kept = await within(held.inputValue({ timeout: FOCUS_CHECK_MS }).catch(() => null), FOCUS_CHECK_MS, text);
              if (kept === null) return out?.isError ? failure(out) : "failed: the page moved on before the field could be checked, so it is not known what the field kept";
              const shortened = kept !== text && kept.length > 0 && keptFrom(kept, text);
              if (shortened && kept.length >= MIN_SECRET_LENGTH) {
                keepSecret(kept);
              } else if (shortened) {
                await type({ target: ref, element: "password field", text: "" }, internalCall);
                const left = await within(held.inputValue({ timeout: HANDLE_READ_MS }).catch(() => null), HANDLE_READ_MS, null);
                return left === "" ? "failed: the field kept too little of the password to hide it, so it was cleared" : "failed: the field kept too little of the password to hide it, and it could not be cleared";
              } else if (!kept && !out?.isError) {
                return "failed: the field did not keep the password";
              }
            }
          }
          if (out?.isError) return failure(out);
          return kind === "password" ? "typed the password" : "typed the username";
        });
      },
      async accountForm(passwordRef) {
        try {
          const raw = (await evaluate({ element: "password field", target: passwordRef, function: ACCOUNT_FORM }, internalCall)) as McpResult;
          if (raw?.isError) return null;
          const read = evaluatedValue(raw) as AccountFormRead | null | undefined;
          return read && Array.isArray(read.fields) ? read : null;
        } catch {
          return null;
        }
      },
      async screenshot() {
        const page = context.pages()[0];
        if (!page || disconnected || dialogOnActingPage() || page.url() === "about:blank") return null;
        await settled(page);
        let timer: NodeJS.Timeout | undefined;
        const shot = await Promise.race([capture(page).catch(() => null), new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), 2 * SCREENSHOT_MS)))]);
        clearTimeout(timer);
        return shot;
      },
      pageUrl() {
        const page = actingPage();
        return !page || disconnected || page.url() === "about:blank" ? null : page.url();
      },
      botProtection() {
        return challenge;
      },
      captcha() {
        return heldBack;
      },
      async close() {
        const bounded = (step: Promise<unknown>) => within(step.catch(() => undefined), CLOSE_STEP_MS, undefined);
        try {
          await bounded(Promise.allSettled([...dialogs].map((dialog) => dialog.dismiss())));
          await bounded(context.unrouteAll({ behavior: "ignoreErrors" }));
          await bounded(mcp.close());
        } finally {
          await chrome.close();
        }
      },
    };
  } catch (err) {
    await chrome.close();
    throw err;
  }
}
