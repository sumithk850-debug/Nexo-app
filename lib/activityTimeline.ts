// KYVORIX AI — the chat "Activity" timeline: one ordered list that joins the app's own progress steps with the verified
// tool-call events, so every row says WHAT ran, on WHAT, how it ended and how it was checked.
// Pure and dependency-free (type imports only) so it is tested directly and used by the browser as-is.
// Nothing here is written by a model: rows come from steps the app performed and tool events it verified.

import type { ActionEvent } from "./actionEngine";
import type { MessageProgress, ProgressStep } from "./progressSteps";

export type ActivityKind = "thinking" | "step" | "read" | "search" | "database" | "deploy" | "web" | "command" | "answer";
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

export function kindForEvent(event: Pick<ActionEvent, "provider" | "operation">): ActivityKind {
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
    const event = latest.get(step.id);
    if (event) used.add(event.actionId);
    rows.push(event ? rowFromEvent(event, step) : {
      id: step.id, kind: stepKind(step), title: step.label, target: step.detail,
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
  const details = event.details ?? {};
  return {
    id: event.actionId,
    kind: kindForEvent(event),
    title: step?.label ?? event.operation.replace(/_/g, " "),
    target: event.target || undefined,
    result: event.summary || undefined,
    status: statusForPhase(event.phase),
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
    total: rows.filter((row) => row.kind !== "thinking").length,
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
