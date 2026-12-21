// KYVORIX AI — pure helpers for loading, matching active runbooks, and
// formatting live capability status snapshots from SKILL.md.
// Zero "server-only" or "@/" imports so server routes and Node verification
// scripts share the exact same behavior.

export type RunbookKey = "A" | "B" | "C" | "D" | "E" | "F" | "G";

export type OAuthConnectionState =
  | "connected"
  | "expired"
  | "disconnected"
  | "unknown";

export interface LiveCapabilityStatus {
  signedIn: boolean;
  environmentAccess: boolean | null;
  github: {
    connected: boolean;
    hasAppInstallation: boolean;
    selectedRepo: string | null;
    state: "connected" | "disconnected" | "unknown";
  };
  vercel: {
    state: OAuthConnectionState;
    username: string | null;
  };
  supabase: {
    state: OAuthConnectionState;
    username: string | null;
  };
  wikipedia: {
    enabled: boolean | null;
  };
  craftV5: {
    state: "active" | "expired" | "not_started" | "unknown";
  };
  browserAutomation: {
    connected: boolean | null;
    deviceLabel: string | null;
  };
}

const FULL_SKILL_QUERY_PATTERN =
  /\b(?:skill\.md|capabilit(?:y|ies)|limitations?|what can you do|what can't you do|what cannot you do|can you (?:access|read|write|edit|delete|commit|push|deploy|run|build|test|browse|search|generate|create|connect|use|check)|how do i connect|how to connect|runbooks?)\b|(?:හැකියාවන්|හැකියාව|පුළුවන්ද|බැරිද|මොනවද කරන්න පුළුවන්|කරන්න පුළුවන්|කරන්න බැරි|ස්කිල්)/i;

const LIVE_STATUS_QUERY_PATTERN =
  /\b(?:skill\.md|capabilit(?:y|ies)|limitations?|what can you do|what's connected|whats connected|connected|status|integrations?|environment access|github|repo(?:sitory|sitories)?|vercel|deploy(?:ment|ments)?|supabase|database|\bsql\b|tables?|schema|wikipedia|craft v5|browser automation|dom fix|extension|command runner|clone|build|test|lint|audit|push|commit|token)\b|(?:\b(?:ghp|github_pat|vcp|sbp)_[A-Za-z0-9_-]{8,}\b)|(?:හැකියාවන්|පුළුවන්ද|සම්බන්ධ|ගිට්හබ්|ගිට්|රිපෝ(?!ට්|ට)|වර්ෂල්|වර්සෙල්|සූපබේස්|ඩේටාබේස්|ටෝකන්|ඩිප්ලෝයි|බිල්ඩ්|ටෙස්ට්|ක්ලෝන්|විකිපීඩියා)/i;

const RUNBOOK_MATCHERS: Array<{ key: RunbookKey; pattern: RegExp }> = [
  {
    key: "F",
    pattern:
      /\b(?:github token|vercel token|personal access token|access token|api token|api key|pat\b|rotate|revoke)\b|(?:\b(?:ghp|github_pat|vcp|sbp)_[A-Za-z0-9_-]{8,}\b)|(?:ටෝකන්|ටෝකර්)/i,
  },
  {
    key: "A",
    pattern:
      /\b(?:vercel|deploy(?:ment|ments|ed)?|runtime logs?|production error|500|502|503|504|timed? out|timeout|blank page|build failed|promote)\b|(?:වර්ෂල්|වර්සෙල්|ඩිප්ලෝයි|රන් ටයිම්|රන්ටයිම්|ලොග්ස්?)/i,
  },
  {
    key: "B",
    pattern:
      /\b(?:github|repo(?:sitory|sitories|s)?|commit|branch|pull request|\bpr\b|diff|patch|code review|read file|edit file|create repo)\b|(?:ගිට්හබ්|ගිට්|රිපෝ(?!ට්|ට)|ෆයිල්|කමිට්)/i,
  },
  {
    key: "C",
    pattern:
      /\b(?:supabase|postgres(?:ql)?|database|\bdb\b|\bsql\b|schema cache|migration|rpc|tables?|columns?|rows?|rls)\b|(?:සූපබේස්|ඩේටාබේස්|ටේබල්|මයිග්‍රේෂන්)/i,
  },
  {
    key: "D",
    pattern:
      /\b(?:environment access|command runner|clone|npm run|pnpm|yarn|install|build|lint|test|audit|screenshot|git push|run (?:the )?(?:tests?|build|lint|checks?))\b|(?:ක්ලෝන්|බිල්ඩ්|ටෙස්ට්|ඕඩිට්|රන් කරන්න|ස්ක්‍රීන්ෂොට්)/i,
  },
  {
    key: "E",
    pattern:
      /\b(?:web research|deep research|tavily|wikipedia|search (?:the )?web|latest news|current price|https?:\/\/)\b|(?:සොයන්න|අලුත්ම|පුවත්|විකිපීඩියා|වෙබ්)/i,
  },
  {
    key: "G",
    pattern:
      /\b(?:excel|xlsx|spreadsheet|workbook|powerpoint|pptx|presentation|slide deck|nexo live|voice mode|browser automation|dom fix|computed styles|console errors)\b|(?:එක්සෙල්|ප්‍රසන්ටේෂන්|ස්ලයිඩ්|වොයිස්)/i,
  },
];

export const COMPACT_SKILL_SUMMARY = [
  "KYVORIX AI CAPABILITIES SUMMARY (source of truth: SKILL.md):",
  "- Modes & Quotas: Low/Medium (Free, shared 500 Credits rolling 5h window), Max (Pro 100 / Ultra 250 Credits/day), Coder Mode (Craft V3 Lite, Craft V5 48h trial; shared 120 Credits/day; Craft V3/V4 locked Pro).",
  "- Research & Knowledge: Tavily web research, public URL reader, Wikipedia search (if enabled), Daily News (/news), YouTube search.",
  "- Integrations: GitHub (public repo search/read without auth; OAuth/App connected file read/batch read up to 25 files, MCP tools, dev intelligence, approval-gated commits up to 50 files & repo creation, single-repo <=30d encrypted token panel; legacy personal-token route retired 410); Vercel (OAuth project/deployment list + approval-gated promotion); Supabase (OAuth project/table/schema/redacted row read + approval-gated validated SQL).",
  "- Command Runner: Ephemeral GitHub Actions runner (install/audit/lint/build/test, approval-gated custom commands & git push, screenshot vision) when signed in, GitHub connected, and Settings -> Environment Access is ON.",
  "- Multimodal & Artifacts: Image generation, attachments (up to 10 files / 6 PDF pages), screenshot vision, downloadable Excel (.xlsx) & PowerPoint (.pptx), Live Voice (Nexo Live, 20 min/day, 60s/turn).",
  "- Autonomy & UX: Parallel sub-agents (2-5), durable background missions (/missions), playbooks, watchers, self-heal loops, browser automation & DOM fix (/browser-automation), live progress, continuation (up to 10), checkpoints, clarification cards, chat folders, Context Bridge (EN/SI), push notifications.",
  "- User-Provided Tokens & Safety: A pasted GitHub or Vercel token is removed from the message by the app and held privately for ONE task; you never see it. When present, the matching READ-ONLY tools use it (Vercel: projects and deployments; GitHub: files of one exact owner/repo). A pasted token can never write, deploy, read Vercel logs, or touch Supabase. Never echo, log, save, or commit any token. Never pretend a call ran without verified tool output. Writes need explicit approval through the connected flow. The app adds the revoke reminder itself after the answer.",
].join("\n");

/** True when the user is asking for the full capabilities/boundaries manifest. */
export function isCapabilityOrSkillQuery(message: string): boolean {
  const sample = String(message ?? "").slice(0, 4_000);
  return FULL_SKILL_QUERY_PATTERN.test(sample);
}

/** True when injecting the real-time live capability snapshot helps truthfulness. */
export function shouldIncludeLiveCapabilityStatus(message: string): boolean {
  const sample = String(message ?? "").slice(0, 4_000);
  return LIVE_STATUS_QUERY_PATTERN.test(sample);
}

/** Returns up to 2 matching active runbook keys for the current user message. */
export function matchRunbookKeys(message: string): RunbookKey[] {
  const sample = String(message ?? "").slice(0, 4_000);
  const matched: RunbookKey[] = [];
  for (const entry of RUNBOOK_MATCHERS) {
    if (entry.pattern.test(sample)) {
      matched.push(entry.key);
      if (matched.length >= 2) break;
    }
  }
  return matched;
}

/** Extracts only the matching Section 20 Runbook markdown blocks from SKILL.md. */
export function extractActiveRunbooks(markdown: string, message: string): string {
  const keys = matchRunbookKeys(message);
  if (keys.length === 0 || !markdown.trim()) return "";

  const blocks: string[] = [];
  for (const key of keys) {
    const marker = `### Runbook ${key} `;
    const start = markdown.indexOf(marker);
    if (start < 0) continue;
    const nextHeading = markdown.indexOf("\n### Runbook ", start + marker.length);
    const nextSection = markdown.indexOf("\n## ", start + marker.length);
    const candidates = [nextHeading, nextSection].filter((idx) => idx >= 0);
    const end = candidates.length > 0 ? Math.min(...candidates) : markdown.length;
    blocks.push(markdown.slice(start, end).trim());
  }
  return blocks.join("\n\n");
}

/**
 * Formats a compact, zero-secret real-time capability snapshot for the current user.
 * Tells the model exactly what is ready right now vs what still needs setup.
 */
export function formatLiveCapabilitySnapshot(status: LiveCapabilityStatus): string {
  if (!status.signedIn) {
    return [
      "",
      "",
      "LIVE CAPABILITY STATUS FOR THIS USER (real-time server snapshot):",
      "- Session: Guest (not signed in).",
      "- Ready now: Low/Medium chat, public web research, public URL reader, public GitHub search/read, Daily News, YouTube search.",
      "- Requires sign-in: Connected GitHub/Vercel/Supabase integrations, Environment Access / Command Runner, Craft V5 trial, Live Voice, Image generation, Browser Automation, Playbooks/Watchers/Missions, Push notifications.",
      "- Rule: State this plainly when relevant. Never claim a private integration, command, or write action ran.",
    ].join("\n");
  }

  const missing: string[] = [];

  const githubLabel =
    status.github.state === "unknown"
      ? "unknown (status read unavailable)"
      : status.github.connected
        ? `connected${status.github.hasAppInstallation ? " (GitHub App installed)" : " (OAuth)"}${status.github.selectedRepo ? `, selected repo: ${status.github.selectedRepo}` : ", no repo selected"}`
        : "not connected";
  if (status.github.state === "disconnected") missing.push("connect GitHub in Settings -> Integrations");
  else if (status.github.connected && !status.github.selectedRepo) missing.push("select a GitHub repository (or name one in the request)");

  const vercelLabel =
    status.vercel.state === "connected"
      ? `connected${status.vercel.username ? ` (${status.vercel.username})` : ""}`
      : status.vercel.state === "expired"
        ? "expired (reconnect in Settings -> Integrations)"
        : status.vercel.state === "unknown"
          ? "unknown (status read unavailable)"
          : "not connected";
  if (status.vercel.state === "disconnected") missing.push("connect Vercel in Settings -> Integrations");
  if (status.vercel.state === "expired") missing.push("reconnect Vercel in Settings -> Integrations");

  const supabaseLabel =
    status.supabase.state === "connected"
      ? `connected${status.supabase.username ? ` (${status.supabase.username})` : ""}`
      : status.supabase.state === "expired"
        ? "expired (reconnect in Settings -> Integrations)"
        : status.supabase.state === "unknown"
          ? "unknown (status read unavailable)"
          : "not connected";
  if (status.supabase.state === "disconnected") missing.push("connect Supabase in Settings -> Integrations");
  if (status.supabase.state === "expired") missing.push("reconnect Supabase in Settings -> Integrations");

  const envLabel =
    status.environmentAccess === true
      ? "ON"
      : status.environmentAccess === false
        ? "OFF (turn ON in Settings -> Environment Access)"
        : "unknown";
  if (status.environmentAccess === false) missing.push("turn Environment Access ON for Command Runner jobs");

  const wikipediaLabel =
    status.wikipedia.enabled === true
      ? "enabled"
      : status.wikipedia.enabled === false
        ? "disabled"
        : "unknown";

  const craftV5Label =
    status.craftV5.state === "active"
      ? "trial active"
      : status.craftV5.state === "expired"
        ? "trial expired"
        : status.craftV5.state === "not_started"
          ? "not activated yet (48h trial available)"
          : "unknown";

  const browserLabel =
    status.browserAutomation.connected === true
      ? `paired${status.browserAutomation.deviceLabel ? ` (${status.browserAutomation.deviceLabel})` : ""}`
      : status.browserAutomation.connected === false
        ? "not paired (/browser-automation)"
        : "unknown";

  return [
    "",
    "",
    "LIVE CAPABILITY STATUS FOR THIS USER (real-time server snapshot — never invent beyond this):",
    `- Session: Signed in.`,
    `- GitHub: ${githubLabel}.`,
    `- Vercel: ${vercelLabel}.`,
    `- Supabase: ${supabaseLabel}.`,
    `- Environment Access (Command Runner): ${envLabel}.`,
    `- Wikipedia: ${wikipediaLabel}.`,
    `- Craft V5: ${craftV5Label}.`,
    `- Browser Automation: ${browserLabel}.`,
    ...(missing.length > 0
      ? [`- Setup still needed for disconnected features: ${missing.join("; ")}.`]
      : ["- All core integrations and Environment Access are ready."]),
    "- Rule: Answer truthfully using this live snapshot. Never claim an unconfigured integration or write action ran.",
  ].join("\n");
}

/**
 * Formats the SKILL.md context injected into the server system prompt.
 * - Capability/limitation/SKILL.md questions receive the full SKILL.md manifest
 *   (including all Active Operating Runbooks).
 * - Task turns matching specific workflows receive the compact summary PLUS
 *   only the matching step-by-step Active Runbook(s) to save credits.
 * - Ordinary chat turns receive only the compact summary.
 */
export function buildSkillContextFromMarkdown(message: string, markdown: string): string {
  const trimmed = markdown.trim();
  if (!trimmed) {
    return `\n\n${COMPACT_SKILL_SUMMARY}`;
  }
  if (isCapabilityOrSkillQuery(message)) {
    const capped = trimmed.slice(0, 36_000);
    return `\n\nKYVORIX SKILL MANIFEST (authoritative capability, boundary & active runbook guide — follow strictly, never leak secrets or internal provider names, and never claim unverified actions ran):\n\n${capped}`;
  }
  const activeRunbooks = extractActiveRunbooks(trimmed, message);
  if (activeRunbooks) {
    return `\n\n${COMPACT_SKILL_SUMMARY}\n\nACTIVE OPERATING RUNBOOK(S) FOR THIS REQUEST (follow step-by-step):\n\n${activeRunbooks}`;
  }
  return `\n\n${COMPACT_SKILL_SUMMARY}`;
}
