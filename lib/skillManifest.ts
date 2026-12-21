// KYVORIX AI — pure helpers for loading and selecting SKILL.md context.
// Zero "server-only" or "@/" imports so server routes and Node verification
// scripts share the exact same behavior.

const FULL_SKILL_QUERY_PATTERN =
  /\b(?:skill\.md|capabilit(?:y|ies)|limitations?|what can you do|what can't you do|what cannot you do|can you (?:access|read|write|edit|delete|commit|push|deploy|run|build|test|browse|search|generate|create|connect|use|check)|how do i connect|how to connect|integrations?|environment access|github token|vercel token|personal access token|access token|api token|craft v\d|nexo live|sub[- ]?agents?|playbooks?|watchers?|self[- ]?heal|browser automation|dom fix|quota|credits?|excel|pptx|presentation|pdf|voice mode|missions?)\b|(?:\b(?:ghp|github_pat|vcp|sbp)_[A-Za-z0-9_-]{8,}\b)|(?:හැකියාවන්|හැකියාව|පුළුවන්ද|බැරිද|මොනවද කරන්න පුළුවන්|කරන්න පුළුවන්|කරන්න බැරි|ටෝකන්|ගිට්හබ්|වර්ෂල්|වර්සෙල්|සූපබේස්|ස්කිල්)/i;

export const COMPACT_SKILL_SUMMARY = [
  "KYVORIX AI CAPABILITIES SUMMARY (source of truth: SKILL.md):",
  "- Modes & Quotas: Low/Medium (Free, shared 500 Credits rolling 5h window), Max (Pro 100 / Ultra 250 Credits/day), Coder Mode (Craft V3 Lite, Craft V5 48h trial; shared 120 Credits/day; Craft V3/V4 locked Pro).",
  "- Research & Knowledge: Tavily web research, public URL reader, Wikipedia search (if enabled), Daily News (/news), YouTube search.",
  "- Integrations: GitHub (public repo search/read without auth; OAuth/App connected file read/batch read up to 25 files, MCP tools, dev intelligence, approval-gated commits up to 50 files & repo creation, single-repo <=30d encrypted token panel; legacy personal-token route retired 410); Vercel (OAuth project/deployment list + approval-gated promotion); Supabase (OAuth project/table/schema/redacted row read + approval-gated validated SQL).",
  "- Command Runner: Ephemeral GitHub Actions runner (install/audit/lint/build/test, approval-gated custom commands & git push, screenshot vision) when signed in, GitHub connected, and Settings -> Environment Access is ON.",
  "- Multimodal & Artifacts: Image generation, attachments (up to 10 files / 6 PDF pages), screenshot vision, downloadable Excel (.xlsx) & PowerPoint (.pptx), Live Voice (Nexo Live, 20 min/day, 60s/turn).",
  "- Autonomy & UX: Parallel sub-agents (2-5), durable background missions (/missions), playbooks, watchers, self-heal loops, browser automation & DOM fix (/browser-automation), live progress, continuation (up to 10), checkpoints, clarification cards, chat folders, Context Bridge (EN/SI), push notifications.",
  "- User-Provided Tokens & Safety: Never echo, log, save, or commit any user token (ghp_*, github_pat_*, vcp_*, etc.). Never pretend an external API call or write ran without verified tool output. Require explicit approval before any write/push/deploy/SQL mutation. Remind users to revoke/rotate tokens pasted in chat.",
].join("\n");

/** True when the user is asking about capabilities, limits, integrations, tokens, or SKILL.md. */
export function isCapabilityOrSkillQuery(message: string): boolean {
  const sample = String(message ?? "").slice(0, 4_000);
  return FULL_SKILL_QUERY_PATTERN.test(sample);
}

/**
 * Formats the SKILL.md context injected into the server system prompt.
 * Ordinary chat turns receive a concise summary to save quota tokens;
 * capability, integration, limitation, and token-related turns receive the
 * full SKILL.md manifest so answers stay completely accurate.
 */
export function buildSkillContextFromMarkdown(message: string, markdown: string): string {
  const trimmed = markdown.trim();
  if (!trimmed) {
    return `\n\n${COMPACT_SKILL_SUMMARY}`;
  }
  if (isCapabilityOrSkillQuery(message)) {
    const capped = trimmed.slice(0, 24_000);
    return `\n\nKYVORIX SKILL MANIFEST (authoritative capability & boundary guide — follow strictly, never leak secrets or internal provider names, and never claim unverified actions ran):\n\n${capped}`;
  }
  return `\n\n${COMPACT_SKILL_SUMMARY}`;
}
