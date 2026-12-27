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
}

export type BrowserAction =
  | { action: "goto"; url: string; note: string; sensitive: boolean }
  | { action: "click"; index: number; note: string; sensitive: boolean }
  | { action: "type"; index: number; text: string; enter: boolean; note: string; sensitive: boolean }
  | { action: "scroll"; direction: "up" | "down"; note: string; sensitive: boolean }
  | { action: "back" | "wait"; note: string; sensitive: boolean }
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
export function parseBrowserAction(raw: string, elements: readonly PageElement[]): BrowserAction | null {
  let data: Record<string, unknown>;
  try { data = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as Record<string, unknown>; } catch { return null; }
  const note = clean(data.note, 140);
  const sensitive = data.sensitive === true;
  const element = () => elements.find((item) => item.i === data.index);
  switch (data.action) {
    case "goto": return isPublicWebUrl(data.url) ? { action: "goto", url: data.url, note, sensitive } : null;
    case "click": return element() ? { action: "click", index: data.index as number, note, sensitive } : null;
    case "type": return element() ? { action: "type", index: data.index as number, text: clean(data.text, 1000), enter: data.enter === true, note, sensitive } : null;
    case "scroll": return { action: "scroll", direction: data.direction === "up" ? "up" : "down", note, sensitive };
    case "back":
    case "wait": return { action: data.action, note, sensitive };
    case "done":
    case "fail": return { action: data.action, answer: clean(data.answer, 4000), note, sensitive };
    default: return null;
  }
}

export type ActionGate = "allow" | "ask" | "refuse";

/** refuse: never done. ask: only after the user taps Approve. */
export function gateBrowserAction(action: BrowserAction, elements: readonly PageElement[]): ActionGate {
  if (action.action === "done" || action.action === "fail") return "allow";
  const target = action.action === "click" || action.action === "type" ? elements.find((item) => item.i === action.index) : undefined;
  if (action.action === "type" && target?.secret) return "refuse";
  if (action.action === "click" && target?.submits) return "ask";
  if (action.action === "type" && action.enter && target?.submits) return "ask";
  return action.sensitive ? "ask" : "allow";
}
