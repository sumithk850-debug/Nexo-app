// KYVORIX AI — keeps raw tool-call text out of assistant replies.
//
// Some models occasionally write a tool call as plain text (an XML wrapper, a
// direct tool tag like <wikipedia_search>...</wikipedia_search>, a special
// token, a JSON payload like {"task":"browse",...}, or a line like
// "functions.github_read_file(...)") instead of using the provider's native
// tool-calling channel. Every tool action is already shown as a card/timeline
// row in the app, so those raw fragments are removed here — both while
// streaming (so a half-written call never flashes on screen) and when final
// text is stored and rendered.

/** Tools the assistant can call. Kept in sync with lib/nativeTools.server.ts by a verification script. */
export const KNOWN_TOOL_NAMES = [
  "kyvorix_capability_guide",
  "kyvorix_daily_news",
  "kyvorix_task_plan",
  "web_fetch_url",
  "tavily_web_research",
  "tavily_search_images",
  "wikipedia_search",
  "github_list_files",
  "github_read_file",
  "github_read_files",
  "github_public_repo",
  "github_search_repositories",
  "supabase_list_projects",
  "supabase_list_tables",
  "supabase_describe_table",
  "supabase_read_rows",
  "vercel_list_projects",
  "vercel_list_deployments",
  "supabase_list_policies",
  "supabase_get_advisors",
  "supabase_list_edge_functions",
  "supabase_mcp_status",
  "vercel_get_deployment",
  "vercel_get_build_logs",
  "vercel_list_domains",
  "vercel_list_env_names",
  "vercel_mcp_status",
  "kyvorix_run_development_tasks",
  "kyvorix_get_development_task_status",
  "kyvorix_view_screenshot",
] as const;

const TOOL_NAME_ALTERNATION = KNOWN_TOOL_NAMES.join("|");

// Paired wrappers that surround a whole call.
const WRAPPER_TAGS = [
  "tool_call",
  "tool_calls",
  "tool_use",
  "tool_code",
  "tool_request",
  "tool_response",
  "function_call",
  "function_calls",
  "function_results",
  "antml:function_calls",
  "invoke",
];

const SPECIAL_TOKEN_BLOCKS: Array<[string, string]> = [
  ["<|tool_calls_section_begin|>", "<|tool_calls_section_end|>"],
  ["<|tool_call_begin|>", "<|tool_call_end|>"],
  ["<｜tool▁calls▁begin｜>", "<｜tool▁calls▁end｜>"],
  ["<｜tool▁call▁begin｜>", "<｜tool▁call▁end｜>"],
];

const OPENERS: string[] = [
  ...WRAPPER_TAGS.map((tag) => `<${tag}`),
  ...KNOWN_TOOL_NAMES.map((tag) => `<${tag}`),
  ...SPECIAL_TOKEN_BLOCKS.map(([open]) => open),
  "<function=",
  "<|python_tag|>",
];

const MAX_OPENER_LENGTH = OPENERS.reduce((max, opener) => Math.max(max, opener.length), 24);
const KNOWN_TOOL_SET = new Set<string>(KNOWN_TOOL_NAMES);
const BROWSE_PAYLOAD_KEYS = new Set(["task", "tasks", "browse_goal", "browse_url", "repository", "ref", "title"]);
const CALL_KEY_RE = new RegExp(`\\{\\s*"(?:name|tool|tool_name|function|recipient_name)"\\s*:\\s*"(?:functions\\.)?(?:${TOOL_NAME_ALTERNATION})"`, "g");
const BROWSE_KEY_RE = /\{\s*"(?:task|tasks)"\s*:\s*(?:"browse"|\[[^\]]*"browse")/g;
const FENCE_TOOL_LANG_RE = /^(?:tool[ _-]?call|tool[ _-]?calls|tool[ _-]?code|tool[ _-]?use|function[ _-]?call|function[ _-]?calls)$/i;
const FENCE_DIRECT_TOOL_CALL_RE = new RegExp(`^(?:functions\\.)?(?:${TOOL_NAME_ALTERNATION})\\s*\\(`, "im");

const STREAMING_TOOL_JSON_START_RE = new RegExp(
  `^\\{\\s*(?:"(?:name|tool|tool_name|function|recipient_name)"\\s*:\\s*"(?:functions\\.)?(?:${TOOL_NAME_ALTERNATION})"|"(?:task|tasks)"\\s*:\\s*(?:"browse"|\\[[^\\]]*"browse"))`,
  "i",
);
const DIRECT_TOOL_TAG_RE = new RegExp(`<\\/?(?:${TOOL_NAME_ALTERNATION})(?:\\s|>|\\/)`, "i");

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Index of the "}" that closes the "{" at `start`, or -1 when the object is not complete yet. */
function matchingBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** True when a parsed JSON object is a leaked tool call or live-browser task payload. */
function isToolPayloadObject(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  for (const key of ["name", "tool", "tool_name", "function", "recipient_name"]) {
    const rawName = record[key];
    if (typeof rawName === "string") {
      const normalized = rawName.replace(/^functions\./i, "").trim();
      if (KNOWN_TOOL_SET.has(normalized)) return true;
    }
  }
  const hasBrowseTask =
    record.task === "browse" ||
    (Array.isArray(record.tasks) && record.tasks.some((item) => item === "browse"));
  if (hasBrowseTask) {
    const hasBrowseArg =
      typeof record.browse_goal === "string" ||
      typeof record.browse_url === "string";
    const keys = Object.keys(record);
    if (hasBrowseArg || (keys.length > 0 && keys.every((key) => BROWSE_PAYLOAD_KEYS.has(key)))) {
      return true;
    }
  }
  return false;
}

/** True when a fenced code block (```json or untagged ```) contains only a leaked tool payload. */
function shouldDropFence(fence: string, streaming: boolean): boolean {
  const match = fence.match(/^(```|~~~)([^\n]*)\n([\s\S]*?)(?:\n(```|~~~)[ \t]*)?$/);
  if (!match) return false;
  const marker = match[1];
  const lang = (match[2] ?? "").trim().toLowerCase();
  const body = (match[3] ?? "").trim();
  const closed = Boolean(match[4]);
  // Preserve ~~~ fences and normal documentation fences (xml, js, ts, python, etc.).
  if (marker !== "```") return false;
  // Drop ```tool_call / ```function_call / ```tool_code fences unconditionally once they start.
  if (FENCE_TOOL_LANG_RE.test(lang)) {
    return true;
  }
  if (lang !== "" && lang !== "json") return false;
  // Drop untagged fences containing a bare call to a known tool (e.g. kyvorix_run_development_tasks(...)).
  if (lang === "" && FENCE_DIRECT_TOOL_CALL_RE.test(body)) {
    return true;
  }
  if (!body.startsWith("{")) return false;
  if (closed) {
    try {
      return isToolPayloadObject(JSON.parse(body));
    } catch {
      return false;
    }
  }
  // Unclosed fence while streaming: hide it once it unmistakably starts a tool call / browse payload.
  if (streaming && STREAMING_TOOL_JSON_START_RE.test(body)) return true;
  return false;
}

function stripJsonObjectsMatching(text: string, pattern: RegExp, streaming: boolean, verify?: (slice: string) => boolean): string {
  let cursor = 0;
  for (let guard = 0; guard < 50; guard++) {
    pattern.lastIndex = cursor;
    const match = pattern.exec(text);
    if (!match) break;
    const end = matchingBrace(text, match.index);
    if (end < 0) {
      if (streaming) {
        // Still being written: hide it until it is complete.
        text = text.slice(0, match.index);
        break;
      }
      if (!verify) {
        text = text.slice(0, match.index) + text.slice(match.index + match[0].length);
        cursor = match.index;
        continue;
      }
      cursor = match.index + match[0].length;
      continue;
    }
    const slice = text.slice(match.index, end + 1);
    if (verify && !verify(slice)) {
      cursor = end + 1;
      continue;
    }
    text = text.slice(0, match.index) + text.slice(end + 1);
    cursor = match.index;
  }
  return text;
}

function stripSegment(segment: string, streaming: boolean): string {
  let text = segment;

  // 1. Paired wrappers: <tool_call>...</tool_call>, <invoke ...>...</invoke>, special tokens.
  for (const tag of WRAPPER_TAGS) {
    const name = escapeRegExp(tag);
    text = text.replace(new RegExp(`<${name}(?:\\s[^>]*)?>[\\s\\S]*?</${name}>`, "gi"), "");
  }
  // 1b. Direct tool-name XML tags written directly by a model, e.g. <wikipedia_search>Sri Lanka</wikipedia_search>.
  for (const tag of KNOWN_TOOL_NAMES) {
    const name = escapeRegExp(tag);
    text = text.replace(new RegExp(`<${name}(?:\\s[^>]*)?>[\\s\\S]*?</${name}>`, "gi"), "");
    text = text.replace(new RegExp(`<${name}(?:\\s[^>]*)?/>`, "gi"), "");
    if (!streaming) {
      text = text.replace(new RegExp(`</?${name}(?:\\s[^>]*)?>`, "gi"), "");
    }
  }
  for (const [open, close] of SPECIAL_TOKEN_BLOCKS) {
    text = text.replace(new RegExp(`${escapeRegExp(open)}[\\s\\S]*?${escapeRegExp(close)}`, "g"), "");
  }
  text = text.replace(/<function=[A-Za-z0-9_.-]+>[\s\S]*?<\/function>/gi, "");
  text = text.replace(/<\|python_tag\|>[^\n]*/g, "");

  // 2. Whole-line call syntax.
  text = text.replace(/^[ \t]*\[TOOL_CALLS\][^\n]*\n?/gim, "");
  text = text.replace(/^[ \t]*(?:call-tool|tool[ _-]?call)\s*[:(·][^\n]*\n?/gim, "");
  text = text.replace(new RegExp(`^[ \\t]*(?:calling\\s+(?:the\\s+)?tool\\s*:?\\s*)?(?:functions\\.)?(?:${TOOL_NAME_ALTERNATION})\\s*\\([^\\n]*\\)[ \\t]*\\n?`, "gim"), "");
  text = text.replace(new RegExp(`^[ \\t]*(?:calling\\s+(?:the\\s+)?tool|using\\s+(?:the\\s+)?tool)\\s*:?\\s*\`?(?:${TOOL_NAME_ALTERNATION})\`?[^\\n]*\\n?`, "gim"), "");

  // 3. JSON call objects that name a known tool, e.g. {"name":"github_read_file","arguments":{...}},
  //    and bare browse payloads like {"task":"browse","browse_goal":...,"browse_url":...}.
  text = stripJsonObjectsMatching(text, CALL_KEY_RE, streaming);
  text = stripJsonObjectsMatching(text, BROWSE_KEY_RE, streaming, (slice) => {
    try {
      return isToolPayloadObject(JSON.parse(slice));
    } catch {
      return false;
    }
  });

  // 4. A call that is still being written (opening marker without its end) is hidden while streaming.
  if (streaming) {
    let cut = -1;
    for (const opener of OPENERS) {
      const index = text.toLowerCase().lastIndexOf(opener.toLowerCase());
      if (index >= 0 && (cut < 0 || index < cut)) cut = index;
    }
    if (cut >= 0) text = text.slice(0, cut);
    // A trailing fragment that might become an opener ("<tool_c", "<wikiped") is held back too.
    const tail = text.slice(Math.max(0, text.length - MAX_OPENER_LENGTH));
    const lower = tail.toLowerCase();
    for (let length = Math.min(lower.length, MAX_OPENER_LENGTH - 1); length > 0; length--) {
      const fragment = lower.slice(lower.length - length);
      if (fragment.startsWith("<") && OPENERS.some((opener) => opener.toLowerCase().startsWith(fragment) && fragment.length < opener.length)) {
        text = text.slice(0, text.length - length);
        break;
      }
    }
  }
  return text;
}

const FAST_TOOL_SYNTAX_RE = new RegExp(
  `<(?:tool|function|invoke|antml|\\|)|<｜|<\\|python_tag|\\[TOOL_CALLS\\]|call-tool|tool[ _-]?call|calling\\s+(?:the\\s+)?tool|using\\s+(?:the\\s+)?tool|functions\\.|"(?:name|tool|tool_name|function|recipient_name|task|tasks)"\\s*:|<\\/?(?:${TOOL_NAME_ALTERNATION})\\b|(?:${TOOL_NAME_ALTERNATION})\\s*\\(|function[ _-]?call`,
  "i",
);

/**
 * True when assistant text appears to contain raw tool-call syntax or a leaked
 * browse JSON payload (used by the tool loop to retry instead of leaking text).
 */
export function containsLeakedToolCallText(input: string): boolean {
  if (!input) return false;
  if (DIRECT_TOOL_TAG_RE.test(input)) return true;
  return stripRawToolCallText(input, { streaming: false }) !== input;
}

/**
 * Removes raw tool-call text from assistant output. Documentation code blocks
 * (such as ```xml or ```js examples and ~~~ fences) are preserved; only fenced
 * ```json / untagged ``` blocks whose entire body is a tool-call or live-browser
 * argument payload are removed. Pass `streaming: true` while the reply is arriving.
 */
export function stripRawToolCallText(input: string, options: { streaming?: boolean } = {}): string {
  const streaming = options.streaming === true;
  if (!input) return input;
  // Cheap early exit for the overwhelming majority of text, which has nothing to remove.
  const endsWithPossibleOpener = streaming && /<[A-Za-z_|｜=▁0-9-]{0,40}$/.test(input);
  if (!FAST_TOOL_SYNTAX_RE.test(input) && !endsWithPossibleOpener) return input;

  // Split into prose and fenced code; clean prose and drop fenced tool-argument JSON payloads.
  const pieces = input.split(/(^|\n)((?:```|~~~)[^\n]*\n[\s\S]*?(?:\n(?:```|~~~)[ \t]*(?=\n|$)|$))/g);
  // Re-assemble: split with two capture groups yields [prose, nl, fence, prose, nl, fence, ...].
  let output = "";
  for (let index = 0; index < pieces.length; index += 3) {
    const prose = pieces[index] ?? "";
    const newline = pieces[index + 1] ?? "";
    const fence = pieces[index + 2] ?? "";
    const cleanedProse = stripSegment(prose, streaming);
    if (fence && shouldDropFence(fence, streaming)) {
      output += cleanedProse;
    } else {
      output += cleanedProse + newline + fence;
    }
  }
  if (output === input) return input;
  // Tidy the gaps left behind without touching the rest of the text.
  return output.replace(/\n{3,}/g, "\n\n").replace(/^\s*\n/, "");
}
