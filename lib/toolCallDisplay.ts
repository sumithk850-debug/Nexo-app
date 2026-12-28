import type { ActionEvent, ActionPhase } from "./actionEngine";
import { decodeTaskPlan, encodeTaskPlan } from "./taskPlan";

const TOOL_LABELS: Record<string, string> = {
  kyvorix_capability_guide: "KYVORIX capability guide",
  kyvorix_task_plan: "Task plan",
  kyvorix_daily_news: "KYVORIX Daily News",
  web_fetch_url: "Web page",
  tavily_web_research: "Web research · Tavily",
  tavily_search_images: "Image search · Tavily",
  wikipedia_search: "Wikipedia search",
  github_search_repositories: "GitHub repository search",
  github_public_repo: "GitHub public repository",
  github_list_files: "GitHub list files",
  github_read_file: "GitHub read file",
  github_read_files: "GitHub read files",
  supabase_list_projects: "Supabase list projects",
  supabase_list_tables: "Supabase list tables",
  supabase_describe_table: "Supabase inspect table",
  supabase_read_rows: "Supabase read rows",
  vercel_list_projects: "Vercel list projects",
  vercel_list_deployments: "Vercel list deployments",
  supabase_list_policies: "Supabase security policies",
  supabase_get_advisors: "Supabase advisors",
  supabase_list_edge_functions: "Supabase edge functions",
  supabase_mcp_status: "Supabase MCP check",
  vercel_get_deployment: "Vercel inspect deployment",
  vercel_get_build_logs: "Vercel build logs",
  vercel_list_domains: "Vercel list domains",
  vercel_list_env_names: "Vercel variable names",
  vercel_mcp_status: "Vercel MCP check",
  kyvorix_run_development_tasks: "Live runner / browser task",
  kyvorix_get_development_task_status: "Check task status",
  kyvorix_view_screenshot: "View screenshot",
  sub_agent_worker: "Sub-agent worker",
};

export function getToolDisplayLabel(operation: string): string {
  return TOOL_LABELS[operation] ?? operation.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function getToolCallLabel(operation: string): string {
  return `Tool call · ${getToolDisplayLabel(operation)}`;
}

export function getActionStatusLabel(phase: ActionPhase): string {
  if (phase === "running") return "calling";
  if (phase === "verifying") return "checking result";
  if (phase === "succeeded") return "verified";
  if (phase === "failed") return "failed";
  if (phase === "cancelled") return "cancelled";
  if (phase === "needs_approval") return "waiting for chat reply";
  if (phase === "needs_connection") return "connection required";
  return "planned";
}

export function getVerificationLabel(level: ActionEvent["verification"]): string {
  if (level === "result_checked") return "verified result";
  if (level === "provider_acknowledged") return "provider confirmed";
  return "not verified";
}

export function latestActionEvents(events: readonly ActionEvent[]): ActionEvent[] {
  const latest = new Map<string, ActionEvent>();
  for (const event of events) {
    const previous = latest.get(event.actionId);
    if (!previous || event.createdAt >= previous.createdAt) latest.set(event.actionId, event);
  }
  return [...latest.values()].sort((a, b) => a.createdAt - b.createdAt);
}

/** Keeps the newest events, without ever dropping the reply's latest checklist or live browser session events. */
export function trimActionEvents(events: readonly ActionEvent[], max: number): ActionEvent[] {
  const latest = latestActionEvents(events);
  if (latest.length <= max) return latest;
  const pinnedIds = new Set<string>();
  const plan = [...latest].reverse().find((event) => event.details?.plan);
  if (plan) pinnedIds.add(plan.actionId);
  // Preserve latest browser start and completion event for every browser jobId so BrowserLiveView never vanishes.
  const latestBrowserByJob = new Map<string, string>();
  const latestBrowserDoneByJob = new Map<string, string>();
  for (const event of latest) {
    const jobId = event.details?.jobId ? String(event.details.jobId) : "";
    if (!jobId) continue;
    if (event.details?.browser) latestBrowserByJob.set(jobId, event.actionId);
    if (event.details?.browserDone) latestBrowserDoneByJob.set(jobId, event.actionId);
  }
  for (const actionId of latestBrowserByJob.values()) pinnedIds.add(actionId);
  for (const actionId of latestBrowserDoneByJob.values()) pinnedIds.add(actionId);

  const pinned = latest.filter((event) => pinnedIds.has(event.actionId));
  const restBudget = Math.max(0, max - pinned.length);
  const rest = latest.filter((event) => !pinnedIds.has(event.actionId));
  const keepSet = new Set<string>([...pinned, ...rest.slice(rest.length - restBudget)].map((event) => event.actionId));
  return latest.filter((event) => keepSet.has(event.actionId));
}

const PROVIDERS = new Set(["github", "supabase", "vercel", "browser", "research", "wikipedia", "custom"]);
const PHASES = new Set(["queued", "running", "verifying", "succeeded", "failed", "needs_approval", "needs_connection", "cancelled"]);
const LEVELS = new Set(["none", "provider_acknowledged", "result_checked"]);

function clip(value: unknown, max: number): string | null {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : null;
}

/** Strict re-validation of an event that crossed a trust boundary (stream, header, storage). */
export function sanitizeActionEvent(raw: unknown): ActionEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  const id = clip(e.id, 140);
  const actionId = clip(e.actionId, 120) ?? (id ? id.replace(/:\d+$/, "") : null);
  const operation = clip(e.operation, 100);
  const summary = clip(e.summary, 500);
  const target = clip(e.target, 400) ?? "";
  if (!id || !actionId || !operation || summary === null) return null;
  if (typeof e.provider !== "string" || !PROVIDERS.has(e.provider)) return null;
  if (typeof e.phase !== "string" || !PHASES.has(e.phase)) return null;
  const verification = typeof e.verification === "string" && LEVELS.has(e.verification) ? e.verification : "none";
  // A success must carry real verification; anything else is shown as unverified work in progress.
  const phase = e.phase === "succeeded" && verification === "none" ? "verifying" : e.phase;
  const details = sanitizeEventDetails(e.details);
  return {
    id, actionId, provider: e.provider as ActionEvent["provider"], operation, phase: phase as ActionEvent["phase"],
    target, summary, verification: verification as ActionEvent["verification"],
    createdAt: typeof e.createdAt === "number" && Number.isFinite(e.createdAt) ? e.createdAt : 0,
    ...(details ? { details } : {}),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Only a few detail fields may cross the trust boundary, each in a strict shape: the repository link, a public
 * https source URL, the command job id (so the chat can show its live output) and a numeric source count.
 */
export function sanitizeEventDetails(raw: unknown): ActionEvent["details"] | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const d = raw as Record<string, unknown>;
  const out: Record<string, string | number> = {};
  if (typeof d.repository === "string" && /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(d.repository)) out.repository = d.repository;
  if (typeof d.url === "string" && /^https:\/\/[^\s<>"']{1,400}$/.test(d.url)) out.url = d.url;
  if (typeof d.jobId === "string" && UUID.test(d.jobId)) out.jobId = d.jobId.toLowerCase();
  if (d.browser === "1") out.browser = "1";
  if (d.browserDone === "1") out.browserDone = "1";
  if (typeof d.tool === "string" && /^[a-z][a-z0-9_]{0,79}$/.test(d.tool)) out.tool = d.tool;
  if (typeof d.sourceCount === "number" && Number.isInteger(d.sourceCount) && d.sourceCount >= 0 && d.sourceCount < 1000) out.sourceCount = d.sourceCount;
  const plan = encodeTaskPlan(decodeTaskPlan(d.plan));
  if (plan) out.plan = plan;
  return Object.keys(out).length ? out : undefined;
}

export function sanitizeActionEvents(raw: unknown, max = 24): ActionEvent[] {
  return Array.isArray(raw) ? raw.slice(0, max).flatMap((item) => { const event = sanitizeActionEvent(item); return event ? [event] : []; }) : [];
}

/**
 * Live markers carry a per-response secret nonce that only the server knows (it travels in a response
 * header, never in the prompt), so text written by the model can never pass for a real tool event.
 */
export function createToolCallStreamMarker(events: readonly ActionEvent[], nonce: string): string {
  // Targets and summaries come from model arguments: a literal "</kyvorix-action>" inside them must not end the marker early.
  const body = JSON.stringify({ n: nonce, e: events.slice(0, 12) }).replace(/</g, "\\u003c");
  return `<kyvorix-action>${body}</kyvorix-action>`;
}

export function consumeToolCallStreamMarkers(text: string, nonce: string | null | undefined): {
  content: string;
  events: ActionEvent[];
  pending: string;
} {
  const events: ActionEvent[] = [];
  let working = text;
  const start = working.lastIndexOf("<kyvorix-action>");
  if (start >= 0 && working.indexOf("</kyvorix-action>", start) < 0) {
    const pending = working.slice(start);
    working = working.slice(0, start);
    const parsedContent = consumeToolCallStreamMarkers(working, nonce);
    return { content: parsedContent.content, events: parsedContent.events, pending };
  }
  const content = working.replace(/<kyvorix-action>([\s\S]*?)<\/kyvorix-action>/g, (_match, raw: string) => {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (nonce && parsed && typeof parsed === "object" && !Array.isArray(parsed) && (parsed as { n?: unknown }).n === nonce) {
        events.push(...sanitizeActionEvents((parsed as { e?: unknown }).e, 12));
      }
    } catch {
      // Malformed or forged markers are removed and never become assistant-visible content.
    }
    return "";
  });
  return { content, events, pending: "" };
}

function clipStrings(value: unknown, max: number): unknown {
  if (typeof value === "string") return value.length > max ? value.slice(0, max) : value;
  if (Array.isArray(value)) return value.map((item) => clipStrings(item, max));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, clipStrings(item, max)]));
  }
  return value;
}

/**
 * Serializes a list for a response header. Servers and proxies reject a response whose headers are too large,
 * which would lose the whole answer, so the list is shrunk until it fits: first long strings are clipped,
 * then the oldest entries are dropped. The same data also travels through the response stream.
 */
export function encodeHeaderJson(items: readonly unknown[], maxEncodedChars = 4_000): string {
  const attempts: unknown[][] = [
    [...items],
    items.map((item) => clipStrings(item, 160)) as unknown[],
  ];
  for (const attempt of attempts) {
    const encoded = encodeURIComponent(JSON.stringify(attempt));
    if (encoded.length <= maxEncodedChars) return encoded;
  }
  let kept = attempts[1];
  while (kept.length > 0) {
    kept = kept.slice(1);
    const encoded = encodeURIComponent(JSON.stringify(kept));
    if (encoded.length <= maxEncodedChars) return encoded;
  }
  return encodeURIComponent("[]");
}
