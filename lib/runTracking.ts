// What the runner actually reported, counted by the server. Pure, no server imports.
import type { TaskPlanItem } from "./taskPlan";

export interface ExecutedRun { name: string; result: unknown }
export interface RunState { jobId: string; status: string; finished: boolean; failedStep: string | null }

const FINISHED = ["completed", "failed", "cancelled", "timed_out"];
const FOLLOW_UP = "Check run ";
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The latest reported state of every run queued or checked in these results, oldest first. */
export function runStates(executed: ReadonlyArray<ExecutedRun>): RunState[] {
  const runs = new Map<string, RunState>();
  for (const { name, result } of executed) {
    if (name !== "kyvorix_run_development_tasks" && name !== "kyvorix_get_development_task_status") continue;
    if (!isRecord(result) || result.ok !== true || !isRecord(result.job)) continue;
    const { id, status } = result.job;
    if (typeof id !== "string" || typeof status !== "string") continue;
    const step = isRecord(result.failedStep) && typeof result.failedStep.name === "string" ? result.failedStep.name.slice(0, 120) : null;
    runs.set(id, { jobId: id, status, finished: FINISHED.includes(status), failedStep: step });
  }
  return [...runs.values()];
}

/** True when the newest finished run did not succeed, so it is worth reading why. */
export function hasFailedRun(executed: ReadonlyArray<ExecutedRun>): boolean {
  const last = runStates(executed).at(-1);
  return Boolean(last && last.finished && last.status !== "completed");
}

/** Keeps a checklist item open while a run is still going, so the next request comes back for its result. */
export function withRunFollowUp(plan: readonly TaskPlanItem[], executed: ReadonlyArray<ExecutedRun>): TaskPlanItem[] {
  const items = plan.map((item) => ({ ...item }));
  // Only a run started here is waited for. Asking about an older run is answered with its current state.
  const started = new Set(runStates(executed.filter((item) => item.name === "kyvorix_run_development_tasks")).map((run) => run.jobId));
  for (const run of runStates(executed)) {
    const title = FOLLOW_UP + run.jobId + " and report the result";
    const existing = items.find((item) => item.title === title);
    if (run.finished) {
      if (existing) existing.status = "done";
    } else if (!existing && started.has(run.jobId)) {
      items.push({ title, status: "in_progress" });
    }
  }
  return items;
}

/** Server-written verdict placed after the tool results; the model may not state a better one. */
export function runVerdict(executed: ReadonlyArray<ExecutedRun>): string {
  const runs = runStates(executed);
  if (!runs.length) return "";
  const lines = runs.map((run) => "- run " + run.jobId + ": " + (!run.finished
    ? "NOT FINISHED (" + run.status + "); there is no pass or fail result yet"
    : run.status === "completed" ? "PASSED" : "DID NOT PASS (" + run.status + (run.failedStep ? ", failed step: " + run.failedStep : "") + ")"));
  return "\n\nRUN RESULTS (reported by the runner, checked by the server):\n" + lines.join("\n")
    + "\nWhen earlier results list the same run differently, this newest entry counts. Say something passed only for a run marked PASSED. A change made after a run is unverified until a new run passes.";
}
