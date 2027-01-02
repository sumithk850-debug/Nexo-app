// KYVORIX AI — pure helpers for reading SKILL.md sections and formatting live capability status
// snapshots. No wording of a user message is inspected here: the model decides which section it needs
// and asks for it through the kyvorix_capability_guide tool.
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
    enabled?: boolean | null;
    connected: boolean | null;
    deviceLabel: string | null;
  };
}

export const RUNBOOK_KEYS: readonly RunbookKey[] = ["A", "B", "C", "D", "E", "F", "G"];

export const CAPABILITY_GUIDE_SECTIONS = [
  "full_manifest",
  "runbook_A", "runbook_B", "runbook_C", "runbook_D", "runbook_E", "runbook_F", "runbook_G",
  "live_status",
  "command_runner_status",
  "master_index",
] as const;
export type CapabilityGuideSection = (typeof CAPABILITY_GUIDE_SECTIONS)[number];

export const COMPACT_SKILL_SUMMARY = [
  "KYVORIX AI CAPABILITIES SUMMARY (source of truth: SKILL.md):",
  "- Modes & Quotas: Low/Medium (Free, shared 500 Credits rolling 5h window), Max (Pro 100 / Ultra 250 Credits/day), Coder Mode (Craft V3 Lite, Craft V5 48h trial; shared 120 Credits/day; Craft V3/V4 locked Pro).",
  "- Research & Knowledge: Tavily web research, public URL reader, Wikipedia search (if enabled), Daily News (/news), YouTube search.",
  "- Integrations: GitHub (public repo search/read without auth; OAuth/App connected file read/batch read up to 25 files, MCP tools, dev intelligence, approval-gated commits up to 50 files & repo creation, single-repo <=30d encrypted token panel; legacy personal-token route retired 410); Vercel (OAuth project/deployment list + approval-gated promotion); Supabase (OAuth project/table/schema/redacted row read + approval-gated validated SQL).",
  "- Command Runner: Ephemeral GitHub Actions runner (install/audit/lint/build/test, approval-gated custom commands & git push, screenshot vision) when signed in, GitHub connected, and Settings -> Environment Access is ON.",
  "- Multimodal & Artifacts: Verified web image search (tavily_search_images; AI image generation retired), attachments (up to 10 files / 6 PDF pages), screenshot vision, downloadable Excel (.xlsx) & PowerPoint (.pptx), Live Voice (Nexo Live, 20 min/day, 60s/turn).",
  "- Autonomy & UX: Parallel sub-agents (2-5), durable background missions (/missions), playbooks, watchers, self-heal loops, live browser automation on public websites (ON whenever Environment Access is ON and GitHub is connected; no pairing), extension DOM fix (/browser-automation), live progress, continuation (up to 10), checkpoints, clarification cards, chat folders, Context Bridge (EN/SI), push notifications.",
  "- Capability Guide: call kyvorix_capability_guide instead of guessing (read-only; you choose what to load). Use sections (full_manifest, runbook_A..runbook_G, live_status, command_runner_status, master_index) or load one Master Guide chapter/anchor (master_doc, headings_only, anchor). Responses stay token-bounded; if has_more is true, call again with offset=next_offset to read the rest.",
  "- User-Provided Tokens & Safety: A pasted GitHub or Vercel token is removed from the message by the app and held privately for ONE task; you never see it. When present, the matching READ-ONLY tools use it (Vercel: projects and deployments; GitHub: files of one exact owner/repo). A pasted token can never write, deploy, read Vercel logs, or touch Supabase. Never echo, log, save, or commit any token. Never pretend a call ran without verified tool output. Writes need explicit approval through the connected flow. The app adds the revoke reminder itself after the answer.",
].join("\n");

/** Extracts one Section 20 runbook block from SKILL.md, or "" when it is missing. */
export function extractRunbook(markdown: string, key: RunbookKey): string {
  if (!markdown.trim()) return "";
  const marker = `### Runbook ${key} `;
  const start = markdown.indexOf(marker);
  if (start < 0) return "";
  const nextHeading = markdown.indexOf("\n### Runbook ", start + marker.length);
  const nextSection = markdown.indexOf("\n## ", start + marker.length);
  const candidates = [nextHeading, nextSection].filter((idx) => idx >= 0);
  const end = candidates.length > 0 ? Math.min(...candidates) : markdown.length;
  return markdown.slice(start, end).trim();
}

/** The whole SKILL.md manifest (capped), for the capability guide tool. */
export function extractFullManifest(markdown: string): string {
  return markdown.trim().slice(0, 36_000);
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
      "- Requires sign-in: Connected GitHub/Vercel/Supabase integrations, Environment Access / Command Runner, Craft V5 trial, Live Voice, Browser Automation, Playbooks/Watchers/Missions, Push notifications.",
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

  // The live cloud browser needs no pairing: the runner workflow is installed by KYVORIX itself on first use.
  const liveBrowserLabel =
    status.environmentAccess === true && status.github.connected
      ? "ON and ready (runs in the GitHub Actions runner, no pairing needed; use the browse task)"
      : status.environmentAccess === false
        ? "OFF until Environment Access is turned ON in Settings"
        : status.github.state === "disconnected"
          ? "needs GitHub to be connected"
          : "unknown";

  const browserLabel =
    status.browserAutomation.enabled === false
      ? "disabled in Integrations"
      : status.browserAutomation.connected === true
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
    `- Browser Automation (live browser on public websites): ${liveBrowserLabel}.`,
    `- Browser Extension (optional, only for reading the user's own open tab): ${browserLabel}.`,
    ...(missing.length > 0
      ? [`- Setup still needed for disconnected features: ${missing.join("; ")}.`]
      : ["- All core integrations and Environment Access are ready."]),
    "- Rule: Answer truthfully using this live snapshot. Never claim an unconfigured integration or write action ran.",
  ].join("\n");
}

/**
 * The context injected into every turn: a compact, always-on capability summary. Detail (the full
 * manifest, a runbook, the live status) is fetched by the model itself with kyvorix_capability_guide.
 */
export function buildSkillContextFromMarkdown(): string {
  return `\n\n${COMPACT_SKILL_SUMMARY}`;
}
