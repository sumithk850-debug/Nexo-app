// KYVORIX AI — last gate between a tool result and the model's context (and the provider).
// 1) Secrets that happen to be inside fetched content never reach a prompt.
// 2) Text from repositories, webpages and databases cannot imitate the markers that frame verified results.
// Pure and dependency-free so it can be verified directly. Structure and key names are never changed.

const SECRET_PATTERNS: RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /\bsb[a-z]?_[A-Za-z0-9_-]{20,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{20,}/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];

// Markers the server itself uses to frame trusted context; the same words inside untrusted data are defused.
const FRAMING_MARKERS = /(END VERIFIED (?:READ-ONLY )?TOOL RESULTS|VERIFIED (?:READ-ONLY )?TOOL RESULTS|END WEB RESEARCH CONTEXT|VERIFIED WEB RESEARCH CONTEXT|NATIVE TOOL RESULT RULE|FINAL-ANSWER COMPLETION RULE|NATIVE TOOL CALLING OVERRIDE|PENDING USER CONFIRMATION|ANSWER NOW)/gi;
const ROLE_LINES = /^(\s*)(system|developer|assistant)\s*:/gim;

export function redactSecretsInText(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, (match, prefix) => (typeof prefix === "string" && /^bearer\s/i.test(prefix) ? prefix : "") + "[redacted]");
  return out;
}

export function defuseFramingText(text: string): string {
  return text
    .replace(FRAMING_MARKERS, (match) => match.replace(/\s/g, " ").replace(/^(.)/, "$1​"))
    .replace(ROLE_LINES, "$1$2​:");
}

function cleanString(text: string): string {
  return defuseFramingText(redactSecretsInText(text));
}

/** Deep copy with every string value cleaned. Keys, numbers, booleans and shape are untouched. */
export function sanitizeToolResult<T>(value: T, depth = 0): T {
  if (depth > 12) return value;
  if (typeof value === "string") return cleanString(value) as unknown as T;
  if (Array.isArray(value)) return value.map((item) => sanitizeToolResult(item, depth + 1)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = sanitizeToolResult(item, depth + 1);
    return out as T;
  }
  return value;
}
