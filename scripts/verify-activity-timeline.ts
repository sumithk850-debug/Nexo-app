import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildActivityRows, countRows, filterRows, kindForEvent, sanitizeCommandOutput, isCommandOperation } from "../lib/activityTimeline";
import { sanitizeActionEvent, sanitizeEventDetails } from "../lib/toolCallDisplay";
import { PROGRESS_UI_TEXT, type MessageProgress } from "../lib/progressSteps";
import type { ActionEvent } from "../lib/actionEngine";

const t = 1_700_000_000_000;
const JOB = "11111111-2222-4333-8444-555555555555";
const event = (actionId: string, provider: ActionEvent["provider"], operation: string, phase: ActionEvent["phase"], extra: Partial<ActionEvent> = {}): ActionEvent => ({
  id: actionId + ":1", actionId, provider, operation, phase, target: "target-" + actionId, summary: "summary-" + actionId,
  verification: phase === "succeeded" ? "result_checked" : "none", createdAt: t, ...extra,
});
const progress: MessageProgress = {
  lang: "en", headline: "Run the tests.", thoughtSummary: "Read scripts, queue the run, report failures.",
  steps: [
    { id: "read", key: "read", label: "Reading your message", status: "done", startedAt: t, endedAt: t + 500 },
    { id: "a1", key: "tool", label: "Running GitHub read files", status: "done", startedAt: t + 600, endedAt: t + 2600 },
    { id: "a2", key: "tool", label: "Running Run development tasks", status: "running", startedAt: t + 3000 },
    { id: "a3", key: "tool", label: "Running Vercel list deployments", status: "failed", startedAt: t + 4000, endedAt: t + 4500 },
  ],
};
const events = [
  event("a1", "github", "github_read_files", "succeeded", { details: { repository: "demo/app", url: "https://github.com/demo/app" } }),
  event("a2", "github", "kyvorix_run_development_tasks", "running", { details: { jobId: JOB } }),
  event("a3", "vercel", "vercel_list_deployments", "failed"),
  event("orphan", "supabase", "supabase_list_tables", "succeeded", { createdAt: t + 5000 }),
];

// --- timeline ---
const rows = buildActivityRows(progress, events);
assert.equal(rows[0].kind, "thinking");
assert.ok(rows[0].result?.includes("Run the tests.") && rows[0].result?.includes("queue the run"), "the thinking row carries the headline and the approach note");
assert.deepEqual(rows.slice(1).map((row) => row.id), ["read", "a1", "a2", "a3", "orphan"], "ordered by time; an event without a step still appears");
const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
assert.equal(byId.read.kind, "step");
assert.equal(byId.a1.kind, "read");
assert.equal(byId.a1.repository, "demo/app");
assert.equal(byId.a1.verification, "result_checked");
assert.equal(byId.a2.kind, "command");
assert.equal(byId.a2.jobId, JOB);
assert.equal(byId.a2.status, "running");
assert.equal(byId.a3.status, "failed");
assert.equal(byId.a3.kind, "deploy");
assert.equal(byId.orphan.kind, "database");
assert.equal(byId.a1.title, "Running GitHub read files", "the step label is kept as the title");
assert.equal(buildActivityRows(undefined, []).length, 0);
assert.equal(buildActivityRows({ lang: "en", steps: [] }, [event("x", "browser", "web_fetch_url", "succeeded")])[0].kind, "web", "events alone still build a timeline (stored messages)");
const twoPhases = buildActivityRows({ lang: "en", steps: [] }, [event("p", "github", "github_list_files", "running", { createdAt: t }), event("p", "github", "github_list_files", "succeeded", { createdAt: t + 10 })]);
assert.equal(twoPhases.length, 1);
assert.equal(twoPhases[0].status, "done", "the newest phase of a tool call wins");

assert.deepEqual(filterRows(rows, "commands").map((row) => row.id), ["a2"]);
assert.deepEqual(filterRows(rows, "issues").map((row) => row.id), ["a3"]);
assert.equal(filterRows(rows, "all").length, rows.length);
assert.deepEqual(countRows(rows), { total: 5, running: 1, failed: 1, waiting: 0, commands: 1 });
assert.equal(kindForEvent({ provider: "wikipedia", operation: "wikipedia_search" }), "search");
assert.equal(kindForEvent({ provider: "research", operation: "tavily_web_research" }), "search");
assert.ok(isCommandOperation("kyvorix_get_development_task_status") && !isCommandOperation("github_read_files"));
const waiting = buildActivityRows({ lang: "en", steps: [] }, [event("w", "github", "kyvorix_run_development_tasks", "needs_approval")]);
assert.equal(waiting[0].status, "waiting");

// --- details cross the trust boundary only in strict shapes ---
assert.deepEqual(sanitizeEventDetails({ repository: "a/b", url: "https://github.com/a/b", jobId: JOB.toUpperCase(), tool: "x_y", sourceCount: 3, secret: "ghp_abcdefghijklmnop1234", extra: { a: 1 } }), { repository: "a/b", url: "https://github.com/a/b", jobId: JOB, tool: "x_y", sourceCount: 3 });
assert.equal(sanitizeEventDetails({ jobId: "not-a-uuid", url: "javascript:alert(1)", repository: "../../etc" }), undefined);
assert.equal(sanitizeEventDetails("string"), undefined);
const cleaned = sanitizeActionEvent({ ...events[1], details: { jobId: JOB, evil: "<script>" } });
assert.equal(cleaned?.details?.jobId, JOB);
assert.ok(cleaned && !("evil" in (cleaned.details ?? {})));

// --- command output is safe to show ---
const raw = "ok\u001b[32m green\u001b[0m\u0007\nAuthorization: Bearer abcdef1234567890\ntoken=ghp_abcdefghijklmnop1234 key=sk-abcdefghijklmnop AIzaSyA1234567890abcdefghijklmnop";
const safe = sanitizeCommandOutput(raw);
assert.ok(!/ghp_|sk-abc|AIza|abcdef1234567890|\u001b|\u0007/.test(safe), "credentials and control characters are removed: " + safe);
assert.ok(safe.includes("green") && safe.includes("[redacted]"));
assert.equal(sanitizeCommandOutput("x".repeat(20_000)).length, 12_000, "output is bounded to the newest part");

// --- both languages carry every new label ---
for (const lang of ["en", "si"] as const) {
  for (const key of ["filterAll", "filterCommands", "filterIssues", "emptyFilter", "details", "hideDetails", "target", "result", "verified", "unverified", "liveOutput", "runnerLogs", "cancelRun", "copy", "copied", "running"] as const) {
    assert.ok(PROGRESS_UI_TEXT[lang][key].length > 0, `${lang}.${key}`);
  }
}

// --- wiring ---
const summary = readFileSync("components/ProgressSummary.tsx", "utf8");
assert.ok(summary.includes("ActivityRowView") && summary.includes("buildActivityRows") && summary.includes("actionEvents"));
assert.ok(summary.includes("md:justify-end") && summary.includes("md:h-full") && summary.includes("md:translate-x-0"), "desktop shows a side drawer, mobile keeps the bottom sheet");
assert.ok(summary.includes('role="tablist"') && summary.includes("aria-selected"));
const rowsSource = readFileSync("components/ActivityRows.tsx", "utf8");
assert.ok(rowsSource.includes("CommandRunDetail") && rowsSource.includes("/api/command-execution?id=") && rowsSource.includes("sanitizeCommandOutput"));
assert.ok(rowsSource.includes('visibilityState === "visible"') && rowsSource.includes("window.clearInterval"), "polling pauses in a hidden tab and stops on unmount");
assert.ok(rowsSource.includes("aria-expanded") && rowsSource.includes("motion-reduce"));
assert.ok(readFileSync("components/MessageBubble.tsx", "utf8").includes("actionEvents={message.actionEvents}"));
assert.ok(readFileSync("lib/nativeTools.server.ts", "utf8").includes("job.id") && readFileSync("lib/nativeTools.server.ts", "utf8").includes("...(jobId ? { jobId } : {})"));

console.log("Activity timeline checks passed: merged rows, filters, command job link, safe details, safe output, drawer layout, labels.");
