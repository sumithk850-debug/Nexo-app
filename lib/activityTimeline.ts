// KYVORIX AI — the chat "Activity" timeline: one ordered list that joins the app's own progress steps with the verified
// tool-call events, so every row says WHAT ran, on WHAT, how it ended and how it was checked.
// Pure and dependency-free (type imports only) so it is tested directly and used by the browser as-is.
// Nothing here is written by a model: rows come from steps the app performed and tool events it verified.

import type { ActionEvent } from "./actionEngine";
import { TASK_PLAN_TOOL_NAME } from "./taskPlan";
import { getToolDisplayLabel } from "./toolCallDisplay";
import type { MessageProgress, ProgressStep } from "./progressSteps";

export type ActivityKind = "thinking" | "step" | "subagent" | "read" | "search" | "database" | "deploy" | "web" | "command" | "answer" | "note";
export type ActivityStatus = "running" | "done" | "failed" | "waiting";
export type ActivityFilter = "all" | "commands" | "issues";

export interface ActivityRow {
  id: string;
  kind: ActivityKind;
  title: string;
  /** One line about what it worked on (path, URL, query, repository + tasks). */
  target?: string;
  /** What came out of it, as checked by the app. */
  result?: string;
  status: ActivityStatus;
  startedAt: number;
  endedAt?: number;
  verification?: ActionEvent["verification"];
  repository?: string;
  url?: string;
  /** Command job whose live output can be shown. */
  jobId?: string;
}

const COMMAND_OPERATIONS = new Set(["kyvorix_run_development_tasks", "kyvorix_get_development_task_status", "kyvorix_view_screenshot"]);

export function isCommandOperation(operation: string): boolean {
  return COMMAND_OPERATIONS.has(operation);
}

export function isNarrationEvent(event: Pick<ActionEvent, "operation">): boolean {
  return event.operation === "narration";
}

export function kindForEvent(event: Pick<ActionEvent, "provider" | "operation">): ActivityKind {
  if (isNarrationEvent(event)) return "note";
  if (event.operation === "sub_agent_worker") return "subagent";
  if (isCommandOperation(event.operation)) return "command";
  switch (event.provider) {
    case "github": return /read|list/.test(event.operation) ? "read" : "web";
    case "supabase": return "database";
    case "vercel": return "deploy";
    case "wikipedia":
    case "research": return "search";
    case "browser": return "web";
    default: return "step";
  }
}

function statusForPhase(phase: ActionEvent["phase"]): ActivityStatus {
  if (phase === "failed" || phase === "cancelled") return "failed";
  if (phase === "needs_approval" || phase === "needs_connection") return "waiting";
  if (phase === "succeeded") return "done";
  return "running";
}

function stepKind(step: ProgressStep): ActivityKind {
  if (step.key === "subagent") return "subagent";
  if (step.key === "answer") return "answer";
  if (step.key === "research" || step.key === "wikipedia" || step.key === "news") return "search";
  if (step.key === "github") return "read";
  if (step.key === "links" || step.key === "preview" || step.key === "images") return "web";
  return "step";
}

/**
 * Builds the timeline. Tool steps and tool events share an id (the action id), so a tool shows up once with the
 * richest information; progress steps without an event stay as plain steps. A "Thinking" row leads when the model
 * wrote a safe one-sentence approach.
 */
export function buildActivityRows(progress: MessageProgress | undefined, events: readonly ActionEvent[] = [], labels: { thinking: string } = { thinking: "Thinking" }): ActivityRow[] {
  const rows: ActivityRow[] = [];
  // The checklist is drawn on its own, so its update calls are not repeated as rows.
  events = events.filter((event) => event.operation !== TASK_PLAN_TOOL_NAME);
  const latest = new Map<string, ActionEvent>();
  for (const event of events) {
    const previous = latest.get(event.actionId);
    if (!previous || event.createdAt >= previous.createdAt) latest.set(event.actionId, event);
  }
  const first = progress?.steps[0]?.startedAt ?? [...latest.values()][0]?.createdAt ?? 0;
  const note = [progress?.headline, progress?.thoughtSummary].filter(Boolean).join("\n\n");
  if (note) rows.push({ id: "thinking", kind: "thinking", title: labels.thinking, result: note, status: "done", startedAt: first });

  const used = new Set<string>();
  for (const step of progress?.steps ?? []) {
    if (step.key === "tool" && step.arg === getToolDisplayLabel(TASK_PLAN_TOOL_NAME)) continue;
    const event = latest.get(step.id);
    if (event) used.add(event.actionId);
    rows.push(event ? rowFromEvent(event, step) : {
      id: step.id, kind: stepKind(step), title: step.key === "subagent" && step.status !== "running" ? (step.status === "failed" ? "Sub-agent failed" : "Sub-agent completed") : step.label, target: step.detail,
      status: step.status, startedAt: step.startedAt, ...(step.endedAt !== undefined ? { endedAt: step.endedAt } : {}),
    });
  }
  // Tool events whose progress step was not delivered (older stored messages, reloads) still appear.
  for (const event of latest.values()) {
    if (!used.has(event.actionId)) rows.push(rowFromEvent(event));
  }
  return rows.sort((a, b) => (a.id === "thinking" ? -1 : b.id === "thinking" ? 1 : a.startedAt - b.startedAt));
}

function rowFromEvent(event: ActionEvent, step?: ProgressStep): ActivityRow {
  if (isNarrationEvent(event)) return { id: event.actionId, kind: "note", title: event.summary, status: "done", startedAt: event.createdAt };
  const details = event.details ?? {};
  const kind = kindForEvent(event);
  const status = statusForPhase(event.phase);
  const defaultTitle = kind === "subagent"
    ? (status === "running" ? "Sub-agent is running" : status === "failed" ? "Sub-agent failed" : "Sub-agent completed")
    : (step?.label ?? event.operation.replace(/_/g, " "));
  return {
    id: event.actionId,
    kind,
    title: defaultTitle,
    target: event.target || undefined,
    result: event.summary || undefined,
    status,
    startedAt: step?.startedAt ?? event.createdAt,
    ...(step?.endedAt !== undefined ? { endedAt: step.endedAt } : {}),
    verification: event.verification,
    ...(typeof details.repository === "string" ? { repository: details.repository } : {}),
    ...(typeof details.url === "string" ? { url: details.url } : {}),
    ...(typeof details.jobId === "string" ? { jobId: details.jobId } : {}),
  };
}

export function filterRows(rows: readonly ActivityRow[], filter: ActivityFilter): ActivityRow[] {
  if (filter === "commands") return rows.filter((row) => row.kind === "command");
  if (filter === "issues") return rows.filter((row) => row.status === "failed" || row.status === "waiting");
  return [...rows];
}

export interface ActivityCounts { total: number; running: number; failed: number; waiting: number; commands: number }

export function countRows(rows: readonly ActivityRow[]): ActivityCounts {
  return {
    total: rows.filter((row) => row.kind !== "thinking" && row.kind !== "note").length,
    running: rows.filter((row) => row.status === "running").length,
    failed: rows.filter((row) => row.status === "failed").length,
    waiting: rows.filter((row) => row.status === "waiting").length,
    commands: rows.filter((row) => row.kind === "command").length,
  };
}

/** Keeps a command log readable and safe to show: no credentials, no control characters, bounded size. */
export function sanitizeCommandOutput(text: string, maxChars = 12_000): string {
  return text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,})\b/g, "[redacted]")
    .replace(/(authorization\s*[:=]\s*(?:bearer|basic)\s+)\S+/gi, "$1[redacted]")
    .slice(-maxChars);
}

// ---------------------------------------------------------------------------------------------------------------
// Inline chat timeline (the Manus-style "Worked for 4m 12s" block): rows grouped into the cards a reader scans.
// ---------------------------------------------------------------------------------------------------------------

export type TimelineItem =
  | { type: "note"; row: ActivityRow }
  | { type: "step"; row: ActivityRow }
  | { type: "group"; kind: ActivityKind; rows: ActivityRow[] };

const GROUPED_KINDS = new Set<ActivityKind>(["command", "read", "search", "database", "deploy", "web"]);

/** Consecutive rows of the same kind (three commands in a row) become one card: "Ran 3 commands". */
export function groupActivityRows(rows: readonly ActivityRow[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const row of rows) {
    if (row.kind === "thinking" || row.kind === "note") { items.push({ type: "note", row }); continue; }
    if (!GROUPED_KINDS.has(row.kind)) { items.push({ type: "step", row }); continue; }
    const last = items[items.length - 1];
    if (last && last.type === "group" && last.kind === row.kind) last.rows.push(row);
    else items.push({ type: "group", kind: row.kind, rows: [row] });
  }
  return items;
}

const GROUP_TITLES: Record<"en" | "si", Record<string, (count: number) => string>> = {
  en: {
    command: (n) => `Ran ${n} command${n === 1 ? "" : "s"}`,
    read: (n) => `Read ${n} source${n === 1 ? "" : "s"}`,
    search: (n) => `Searched ${n} time${n === 1 ? "" : "s"}`,
    database: (n) => `Checked database ${n} time${n === 1 ? "" : "s"}`,
    deploy: (n) => `Checked deployment ${n} time${n === 1 ? "" : "s"}`,
    web: (n) => `Opened ${n} page${n === 1 ? "" : "s"}`,
  },
  si: {
    command: (n) => `විධාන ${n}ක් ධාවනය කළා`,
    read: (n) => `මූලාශ්‍ර ${n}ක් කියෙව්වා`,
    search: (n) => `${n} වතාවක් සෙව්වා`,
    database: (n) => `දත්ත ගබඩාව ${n} වතාවක් පරීක්ෂා කළා`,
    deploy: (n) => `Deployment ${n} වතාවක් පරීක්ෂා කළා`,
    web: (n) => `පිටු ${n}ක් විවෘත කළා`,
  },
};

const GROUP_SUBTITLES: Record<"en" | "si", Record<string, string>> = {
  en: { command: "Command execution", read: "Repository reading", search: "Web search", database: "Database", deploy: "Deployment", web: "Web" },
  si: { command: "විධාන ධාවනය", read: "Repository කියවීම", search: "වෙබ් සෙවීම", database: "දත්ත ගබඩාව", deploy: "Deployment", web: "වෙබ්" },
};

export function groupTitle(kind: ActivityKind, count: number, lang: "en" | "si"): string {
  return (GROUP_TITLES[lang][kind] ?? GROUP_TITLES.en.command)(count);
}

export function groupSubtitle(kind: ActivityKind, lang: "en" | "si"): string {
  return GROUP_SUBTITLES[lang][kind] ?? "";
}

export type TimelineOutcome = "working" | "completed" | "issues" | "stopped";

/**
 * How the block ends. "completed" is only claimed when nothing failed and nothing is still waiting or running
 * after the reply finished; a step left "running" once streaming stopped means the run was cut short.
 */
export function timelineOutcome(rows: readonly ActivityRow[], streaming: boolean): TimelineOutcome {
  if (streaming) return "working";
  if (rows.some((row) => row.status === "failed")) return "issues";
  if (rows.some((row) => row.status === "running" || row.status === "waiting")) return "stopped";
  return "completed";
}

/** Total time shown in the header: first row start to the last end (or now while running). */
export function timelineElapsedMs(rows: readonly ActivityRow[], streaming: boolean, now: number): number {
  const real = rows.filter((row) => row.kind !== "thinking" && row.startedAt > 0);
  if (real.length === 0) return 0;
  const start = Math.min(...real.map((row) => row.startedAt));
  const end = streaming ? now : Math.max(...real.map((row) => row.endedAt ?? row.startedAt));
  return Math.max(0, end - start);
}

export function formatTimelineDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  if (total < 1) return "0s";
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}
