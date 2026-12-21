// KYVORIX AI — ephemeral user-provided tokens (GitHub / Vercel).
//
// A token a user pastes is never sent as message text, never shown to the model and never saved. The browser keeps
// it in memory only and sends it out-of-band in one request header. The server uses it for read-only tools in that
// request and forgets it. Every turn that used one ends with a revoke reminder.
//
// Pure and dependency-free: shared by the browser, the server and the verification script.

export type EphemeralTokenKind = "github" | "vercel";
export type EphemeralTokens = Partial<Record<EphemeralTokenKind, string>>;

export const EPHEMERAL_TOKEN_REQUEST_HEADER = "X-Kyvorix-Ephemeral-Tokens";
/** Set on the reply when a pasted token was used; its value lists the kinds, e.g. "vercel,github". */
export const EPHEMERAL_TOKEN_USED_HEADER = "X-Kyvorix-Ephemeral-Token-Used";

const KIND_PATTERNS: Array<[EphemeralTokenKind, RegExp]> = [
  ["github", /(?:github_pat_[A-Za-z0-9_]{20,255}|gh[pousr]_[A-Za-z0-9]{20,255})/g],
  ["vercel", /vcp_[A-Za-z0-9]{20,255}/g],
];

const VALID: Record<EphemeralTokenKind, RegExp> = {
  github: /^(?:github_pat_[A-Za-z0-9_]{20,255}|gh[pousr]_[A-Za-z0-9]{20,255})$/,
  vercel: /^vcp_[A-Za-z0-9]{20,255}$/,
};

export const TOKEN_LABEL: Record<EphemeralTokenKind, string> = { github: "GitHub", vercel: "Vercel" };

export interface DetectedToken {
  kind: EphemeralTokenKind;
  token: string;
}

/** Finds every GitHub/Vercel token in a piece of text (each token once). */
export function detectSecretTokens(text: string): DetectedToken[] {
  const found: DetectedToken[] = [];
  const seen = new Set<string>();
  for (const [kind, pattern] of KIND_PATTERNS) {
    for (const match of String(text ?? "").matchAll(pattern)) {
      if (!seen.has(match[0])) {
        seen.add(match[0]);
        found.push({ kind, token: match[0] });
      }
    }
  }
  return found;
}

export function containsSecretToken(text: string): boolean {
  return detectSecretTokens(text).length > 0;
}

/** Replaces every token with a harmless marker. Safe to run on anything that is sent, stored or shown. */
export function stripSecretTokens(text: string): string {
  let out = String(text ?? "");
  for (const [kind, pattern] of KIND_PATTERNS) out = out.replace(pattern, `[${TOKEN_LABEL[kind]} token held privately]`);
  return out;
}

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** Builds the request-header value, or null when nothing is held. */
export function encodeEphemeralTokens(tokens: EphemeralTokens): string | null {
  const clean: EphemeralTokens = {};
  for (const kind of Object.keys(VALID) as EphemeralTokenKind[]) {
    const token = tokens[kind];
    if (typeof token === "string" && VALID[kind].test(token)) clean[kind] = token;
  }
  return Object.keys(clean).length ? toBase64Url(JSON.stringify(clean)) : null;
}

/** Reads the request header. Anything malformed, oversized or of an unknown shape yields no tokens. */
export function parseEphemeralTokens(header: string | null | undefined): EphemeralTokens {
  if (!header || header.length > 1_200 || !/^[A-Za-z0-9_-]+$/.test(header)) return {};
  try {
    const parsed: unknown = JSON.parse(fromBase64Url(header));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: EphemeralTokens = {};
    for (const kind of Object.keys(VALID) as EphemeralTokenKind[]) {
      const token = (parsed as Record<string, unknown>)[kind];
      if (typeof token === "string" && VALID[kind].test(token)) out[kind] = token;
    }
    return out;
  } catch {
    return {};
  }
}

export function ephemeralKinds(tokens: EphemeralTokens): EphemeralTokenKind[] {
  return (Object.keys(VALID) as EphemeralTokenKind[]).filter((kind) => Boolean(tokens[kind]));
}

/** Parses the "used" reply header back into kinds. */
export function parseUsedKinds(header: string | null | undefined): EphemeralTokenKind[] {
  return String(header ?? "").split(",").map((part) => part.trim()).filter((part): part is EphemeralTokenKind => part === "github" || part === "vercel");
}

/** The notice appended to a reply after a pasted token was used. Contains no token value. */
export function revokeReminder(kinds: EphemeralTokenKind[], language: "en" | "si" = "en"): string {
  if (kinds.length === 0) return "";
  const names = kinds.map((kind) => TOKEN_LABEL[kind]).join(" / ");
  if (language === "si") {
    return `\n\n---\n\n🔐 **ආරක්ෂාව:** මේ වැඩට ඔබ දුන් ${names} ටෝකන් එක chat එකේ සුරකින්නේ නැත. වැඩේ ඉවර නිසා දැන්ම ${names} settings වලින් ඒ ටෝකන් එක **revoke** (අවලංගු) කරන්න.`;
  }
  return `\n\n---\n\n🔐 **Security:** You gave me a ${names} token for this task. It was not saved in the chat. Since the task is done, please **revoke** that token now in your ${names} settings.`;
}

/** Added to the system prompt for a turn that holds tokens. Never includes the token. */
export function ephemeralTokenPrompt(kinds: EphemeralTokenKind[]): string {
  if (kinds.length === 0) return "";
  const names = kinds.map((kind) => TOKEN_LABEL[kind]).join(" and ");
  return `\n\nUSER-PROVIDED TOKEN: The user privately provided a ${names} token for this task. It is held outside the conversation, so you will never see or need its value, and you must never ask for it, repeat it or guess it. The matching READ-ONLY tools are now available and use it automatically. Use them to do the task. These tokens never allow writes: for any change, explain what to do or use the normal approval flow. Do not claim access to anything a tool result did not return. After finishing, the app adds a reminder to revoke the token; do not write your own long reminder.`;
}
