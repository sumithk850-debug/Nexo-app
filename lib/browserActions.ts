// KYVORIX AI — what the browser agent may do, and when the user must allow it first. Pure and dependency-free.
//
// The model only proposes. These checks look at the structure of the page (field types, form methods), never at
// words, and cannot be switched off by anything a page or a model says.

export interface PageElement {
  i: number;
  tag: string;
  type: string;
  label: string;
  /** Clicking it (or pressing Enter in it) sends a form with a method other than GET. */
  submits: boolean;
  /** Password, one-time code and payment card fields. */
  secret: boolean;
  /** Where it is on the picture, as fractions of its width and height. */
  box?: { x: number; y: number; w: number; h: number };
  /** Visible option labels for <select> controls (capped). */
  options?: string[];
  /** Same-origin iframe index when the element lives inside an embedded frame. */
  frameIdx?: number;
}

export interface TabInfo {
  i: number;
  title: string;
  url: string;
  active: boolean;
}

export interface PageMeta {
  scrollPct?: number;
  scrollY?: number;
  scrollHeight?: number;
  hasModal?: boolean;
  headings?: string[];
  tabCount?: number;
}

/** A tool the page itself offers to agents (WebMCP). */
export interface PageTool { name: string; description: string; schema: string }

export type BrowserAction =
  | { action: "goto"; url: string; note: string; sensitive: boolean }
  | { action: "click"; index: number; note: string; sensitive: boolean }
  | { action: "type"; index: number; text: string; enter: boolean; note: string; sensitive: boolean }
  | { action: "select"; index: number; value: string; note: string; sensitive: boolean }
  | { action: "tab"; index: number; note: string; sensitive: boolean }
  | { action: "scroll"; direction: "up" | "down"; note: string; sensitive: boolean }
  | { action: "back" | "wait"; note: string; sensitive: boolean }
  | { action: "tool"; name: string; args: Record<string, unknown>; note: string; sensitive: boolean }
  | { action: "handoff"; note: string; sensitive: boolean }
  | { action: "done" | "fail"; answer: string; note: string; sensitive: boolean };

export const BROWSER_MAX_ACTIONS = 30;

export function isPublicWebUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2000) return false;
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host.includes(".") && !host.includes(":")) return false;
  if (/(^|\.)(localhost|local|internal)$/.test(host) || host.includes(":")) return false;
  return !/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host);
}

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, max) : "");

/** Turns a model reply into a valid action, or null. */
export function parseBrowserAction(raw: string, elements: readonly PageElement[], tools: readonly PageTool[] = []): BrowserAction | null {
  let data: Record<string, unknown>;
  try { data = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as Record<string, unknown>; } catch { return null; }
  const note = clean(data.note, 140);
  const sensitive = data.sensitive === true;
  const element = () => elements.find((item) => item.i === data.index);
  switch (data.action) {
    case "goto": return isPublicWebUrl(data.url) ? { action: "goto", url: data.url, note, sensitive } : null;
    case "click": return element() ? { action: "click", index: data.index as number, note, sensitive } : null;
    case "type": return element() ? { action: "type", index: data.index as number, text: clean(data.text, 1000), enter: data.enter === true, note, sensitive } : null;
    case "select": {
      const target = element();
      const value = clean(data.value, 160);
      return target && target.tag === "select" && value ? { action: "select", index: data.index as number, value, note, sensitive } : null;
    }
    case "tab": {
      const idx = typeof data.index === "number" && Number.isInteger(data.index) && data.index >= 0 && data.index < 20 ? data.index : -1;
      return idx >= 0 ? { action: "tab", index: idx, note, sensitive } : null;
    }
    case "scroll": return { action: "scroll", direction: data.direction === "up" ? "up" : "down", note, sensitive };
    case "back":
    case "wait": return { action: data.action, note, sensitive };
    case "tool": {
      const args = data.args && typeof data.args === "object" && !Array.isArray(data.args) ? data.args as Record<string, unknown> : {};
      return tools.some((tool) => tool.name === data.name) && JSON.stringify(args).length <= 4000 ? { action: "tool", name: data.name as string, args, note, sensitive } : null;
    }
    case "handoff": return { action: "handoff", note, sensitive };
    case "done":
    case "fail": return { action: data.action, answer: clean(data.answer, 4000), note, sensitive };
    default: return null;
  }
}

/** Sent to the chat composer when the user picks something on the browser picture. */
export const BROWSER_PICK_EVENT = "kyvorix:browser-pick";

export type ActionGate = "allow" | "ask" | "refuse";

export type UserInput =
  | { type: "tap"; x: number; y: number }
  | { type: "text"; text: string }
  | { type: "key"; key: "Enter" | "Backspace" | "Tab" }
  | { type: "scroll"; direction: "up" | "down" }
  | { type: "back" }
  | { type: "forward" }
  | { type: "goto"; url: string }
  | { type: "viewport"; mode: "mobile" | "desktop" }
  | { type: "tab"; index: number }
  | { type: "save_login" };

/** What the user may send to the browser while in control, or null. */
export function parseUserInput(raw: unknown): UserInput | null {
  const data = (raw ?? {}) as Record<string, unknown>;
  const unit = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 1;
  switch (data.type) {
    case "tap": return unit(data.x) && unit(data.y) ? { type: "tap", x: data.x, y: data.y } : null;
    case "text": return typeof data.text === "string" && data.text.length > 0 && data.text.length <= 500 ? { type: "text", text: data.text } : null;
    case "key": return data.key === "Enter" || data.key === "Backspace" || data.key === "Tab" ? { type: "key", key: data.key } : null;
    case "scroll": return { type: "scroll", direction: data.direction === "up" ? "up" : "down" };
    case "back": return { type: "back" };
    case "forward": return { type: "forward" };
    case "goto": return isPublicWebUrl(data.url) ? { type: "goto", url: data.url } : null;
    case "viewport": return data.mode === "mobile" || data.mode === "desktop" ? { type: "viewport", mode: data.mode } : null;
    case "tab": return typeof data.index === "number" && Number.isInteger(data.index) && data.index >= 0 && data.index < 20 ? { type: "tab", index: data.index } : null;
    case "save_login": return { type: "save_login" };
    default: return null;
  }
}

/** Structural loop detector: checks whether the agent repeated the same action signature on the same page. */
export function detectStuckLoop(history: readonly string[], currentUrl: string | null): { stuck: boolean; repeats: number } {
  const recent = history.slice(-6).filter((entry) => entry && !entry.startsWith("The page tool") && !entry.startsWith("Your last reply"));
  if (recent.length < 2) return { stuck: false, repeats: 0 };
  const last = recent[recent.length - 1];
  const sameAction = recent.filter((entry) => entry === last).length;
  if (sameAction >= 2) return { stuck: true, repeats: sameAction };
  // Also catch ping-pong between two identical actions (A, B, A, B).
  if (recent.length >= 4 && recent[recent.length - 1] === recent[recent.length - 3] && recent[recent.length - 2] === recent[recent.length - 4]) {
    return { stuck: true, repeats: 2 };
  }
  // Same URL repeated right after goto/click/scroll errors.
  const hostPrefix = currentUrl ? `[${currentUrl.slice(0, 80)}]` : "";
  if (hostPrefix && recent.filter((entry) => entry.startsWith(hostPrefix)).length >= 5) {
    return { stuck: true, repeats: 3 };
  }
  return { stuck: false, repeats: 0 };
}

/** refuse: never done. ask: only after the user taps Approve. */
export function gateBrowserAction(action: BrowserAction, elements: readonly PageElement[]): ActionGate {
  if (action.action === "done" || action.action === "fail" || action.action === "handoff" || action.action === "tab") return "allow";
  // A page's own tool can do anything and its description is the page's word, so the user always decides.
  if (action.action === "tool") return "ask";
  const target = action.action === "click" || action.action === "type" ? elements.find((item) => item.i === action.index) : undefined;
  if (action.action === "type" && target?.secret) return "refuse";
  if (action.action === "click" && target?.submits) return "ask";
  if (action.action === "type" && action.enter && target?.submits) return "ask";
  return action.sensitive ? "ask" : "allow";
}

/** The newest browser run among a chat's messages. */
export function latestBrowserJobId(messages: ReadonlyArray<{ actionEvents?: ReadonlyArray<{ details?: Record<string, unknown> }> }>): string | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const events = messages[i].actionEvents ?? [];
    for (let j = events.length - 1; j >= 0; j -= 1) {
      const details = events[j].details;
      if (details?.browser && typeof details.jobId === "string") return details.jobId;
    }
  }
  return undefined;
}

/** The last few command runs among a chat's messages, oldest first. */
export function recentCommandJobIds(messages: ReadonlyArray<{ actionEvents?: ReadonlyArray<{ operation?: string; details?: Record<string, unknown> }> }>): string[] {
  const ids = messages.flatMap((message) => (message.actionEvents ?? []).flatMap((event) =>
    event.operation?.startsWith("kyvorix_") && !event.details?.browser && typeof event.details?.jobId === "string" ? [event.details.jobId] : []));
  return [...new Set(ids.reverse())].slice(0, 2).reverse();
}
