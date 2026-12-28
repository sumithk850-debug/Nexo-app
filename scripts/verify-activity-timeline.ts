import { encodeTaskPlan, latestPlanFromEvents } from "../lib/taskPlan";
import { trimActionEvents } from "../lib/toolCallDisplay";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildActivityRows, countRows, filterRows, kindForEvent, sanitizeCommandOutput, isCommandOperation, groupActivityRows, groupTitle, timelineOutcome, timelineElapsedMs, formatTimelineDuration } from "../lib/activityTimeline";
import { ProgressTracker } from "../lib/progressStream.server";
import { createProgressMarker, consumeProgressMarkers, parseProgressSnapshot } from "../lib/progressSteps";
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
assert.equal(kindForEvent({ provider: "research", operation: "tavily_search_images" }), "search");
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
assert.ok(readFileSync("components/MessageBubble.tsx", "utf8").includes("<InlineActivity"), "the chat shows the inline timeline");
assert.ok(readFileSync("lib/nativeTools.server.ts", "utf8").includes("job.id") && readFileSync("lib/nativeTools.server.ts", "utf8").includes("...(jobId ? { jobId } : {})"));


// ---- inline timeline: narration, grouping, outcome, live events ---------------------------------------------------
{
  const say = (id: string, text: string, at: number): ActionEvent => ({ id: id + ":0", actionId: id, provider: "custom", operation: "narration", phase: "queued", target: "narration", summary: text, verification: "none", createdAt: at });
  const cmd = (id: string, at: number, phase: ActionEvent["phase"] = "succeeded"): ActionEvent => event(id, "github", "kyvorix_run_development_tasks", phase, { createdAt: at, target: "o/r · build" });
  const evs = [say("say-0-1", "Checking the repository structure.", t), cmd("c1", t + 1000), cmd("c2", t + 2000), say("say-1-1", "Now running the tests.", t + 3000), cmd("c3", t + 4000)];
  const rows = buildActivityRows(undefined, evs);
  assert.deepEqual(rows.map((r) => r.kind), ["note", "command", "command", "note", "command"], "narration is a note row, in order");
  assert.equal(rows[0].title, "Checking the repository structure.");
  const items = groupActivityRows(rows);
  assert.deepEqual(items.map((i) => i.type), ["note", "group", "note", "group"], "consecutive commands become one card");
  assert.equal((items[1] as { rows: unknown[] }).rows.length, 2);
  assert.equal(groupTitle("command", 1, "en"), "Ran 1 command");
  assert.equal(groupTitle("command", 2, "en"), "Ran 2 commands");
  assert.match(groupTitle("command", 2, "si"), /2/);
  assert.equal(countRows(rows).total, 3, "narration lines are not counted as work");
  assert.equal(kindForEvent({ provider: "custom", operation: "narration" }), "note");
  assert.equal(timelineOutcome(rows, true), "working");
  assert.equal(timelineOutcome(rows, false), "completed");
  const failedRows = buildActivityRows(undefined, [cmd("c1", t, "failed")]);
  assert.equal(timelineOutcome(failedRows, false), "issues");
  const stuck = buildActivityRows(undefined, [cmd("c1", t, "running")]);
  assert.equal(timelineOutcome(stuck, false), "stopped", "a step still running after the reply ended is never reported as completed");
  assert.equal(formatTimelineDuration(252_000), "4m 12s");
  assert.equal(formatTimelineDuration(900), "0s");
  assert.equal(timelineElapsedMs(rows, true, t + 10_000), 10_000);

  // Narration crosses the stream through the live snapshot, re-validated on arrival.
  const emitted: ReturnType<ProgressTracker["snapshot"]>[] = [];
  const tracker = new ProgressTracker((snapshot) => emitted.push(snapshot), 0);
  tracker.start("tool", { id: "c1", arg: "Run" });
  tracker.addEvent(say("say-0-1", "Checking the repository structure.", t));
  tracker.addEvent(cmd("c1", t + 1000, "running"));
  tracker.addEvent(cmd("c1", t + 2000, "succeeded"));
  const last = emitted[emitted.length - 1];
  assert.equal(last.toolEvents?.length, 2, "one event per action id, latest state wins");
  assert.equal(last.toolEvents?.find((e) => e.actionId === "c1")?.phase, "succeeded");
  const parsed = consumeProgressMarkers(createProgressMarker(last)).snapshots[0];
  assert.equal(parsed.toolEvents?.length, 2, "events survive the marker round trip");
  assert.equal(parseProgressSnapshot({ lang: "en", steps: [], toolEvents: [{ ...say("x", "hi there", t), provider: "evil" }] })?.toolEvents, undefined, "a forged event is dropped");
  for (let i = 0; i < 40; i += 1) tracker.addEvent(say("say-" + i, "line " + i, t + i));
  assert.ok((tracker.snapshot().toolEvents?.length ?? 0) <= 30, "the live event list is bounded");
}
const nativeSource = readFileSync("lib/nativeTools.server.ts", "utf8");
assert.ok(nativeSource.includes("LIVE NARRATION") && nativeSource.includes('operation: "narration"'), "tool rounds ask for and emit a narration line");
assert.ok(readFileSync("app/api/chat/route.ts", "utf8").includes("progress.addEvent(event)"), "events are streamed live during the tool loop");

console.log("Activity timeline checks passed: merged rows, filters, command job link, safe details, safe output, drawer layout, labels.");

// Task checklist: the newest plan wins, it survives sanitising and trimming, and its update calls are not rows.
{
  const planEvent = (id: string, createdAt: number, status: string) => ({
    id, actionId: id, provider: "custom" as const, operation: "kyvorix_task_plan", phase: "succeeded" as const, target: "plan", summary: "ok",
    verification: "result_checked" as const, createdAt, details: { plan: encodeTaskPlan([{ title: "පරීක්ෂා කරන්න", status }])! },
  });
  const events = [planEvent("p1", 1, "pending"), planEvent("p2", 2, "done")];
  const filler = Array.from({ length: 20 }, (_, index) => ({ ...planEvent(`f${index}`, 10 + index, "done"), operation: "web_fetch_url", details: undefined }));
  if (latestPlanFromEvents(events)[0]?.status !== "done") throw new Error("Newest task plan must win");
  if (latestPlanFromEvents(trimActionEvents([...events, ...filler], 12))[0]?.status !== "done") throw new Error("Trimming must keep the task plan");
  if (!sanitizeEventDetails(events[1].details)?.plan) throw new Error("Sanitiser must keep a valid task plan");
  if (sanitizeEventDetails({ plan: "not json" })) throw new Error("Sanitiser must drop a malformed plan");
  if (buildActivityRows(undefined, events).length !== 0) throw new Error("Plan updates must not become timeline rows");
}

// Browser session pinning: trimming must keep both the browser start event and browserDone event per jobId.
{
  const jobId = "11111111-2222-3333-4444-555555555555";
  const bStart = {
    id: "b-start", actionId: "b-start", provider: "browser" as const, operation: "kyvorix_run_development_tasks",
    phase: "running" as const, target: "wikipedia.org", summary: "Browsing", verification: "none" as const,
    createdAt: 1, details: { jobId, browser: "1" as const },
  };
  const bDone = {
    id: "b-done", actionId: "b-done", provider: "browser" as const, operation: "kyvorix_get_development_task_status",
    phase: "succeeded" as const, target: "wikipedia.org", summary: "Done", verification: "result_checked" as const,
    createdAt: 2, details: { jobId, browser: "1" as const, browserDone: "1" as const },
  };
  const filler = Array.from({ length: 20 }, (_, i) => ({
    ...bDone, id: `f-${i}`, actionId: `f-${i}`, operation: "web_fetch_url",
    createdAt: 10 + i, details: undefined,
  }));
  const trimmed = trimActionEvents([bStart, bDone, ...filler], 12);
  if (!trimmed.some((e) => e.details?.browser === "1" && e.details?.jobId === jobId)) throw new Error("Trimming must keep browser start event");
  if (!trimmed.some((e) => e.details?.browserDone === "1" && e.details?.jobId === jobId)) throw new Error("Trimming must keep browserDone event");
  if (trimmed.length !== 12) throw new Error(`Trimming should still cap at 12, got ${trimmed.length}`);
}
