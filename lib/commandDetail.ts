/** What one step of a command job shows in its detail sheet, taken from the job's stored steps and output. */
export interface CommandStep {
  name: string;
  status: string;
  conclusion: string | null;
  command?: string;
  startedAt?: string;
  endedAt?: string;
}

export interface StepOutput {
  /** The command line(s) that really ran, when the step only names a kind of command. */
  request: string;
  output: string;
  exitCode: number | null;
  /** The start of this step's output is no longer kept. */
  trimmed: boolean;
}

/** The runner frames each task as "=== Name ===" … "[Name] exit code N". */
export function stepOutput(log: string, step: CommandStep): StepOutput {
  const marker = `=== ${step.name} ===\n`;
  const at = log.lastIndexOf(marker);
  const endMark = `[${step.name}] `;
  let body: string;
  let trimmed = false;
  if (at >= 0) body = log.slice(at + marker.length);
  else if (log.includes(endMark)) { body = log.slice(0, log.indexOf(endMark) + endMark.length + 200); trimmed = true; }
  else {
    // Steps run by the workflow itself (the push) report after the runner has finished.
    const finished = log.lastIndexOf("KYVORIX runner finished:");
    body = finished >= 0 ? log.slice(log.indexOf("\n", finished) + 1) : "";
    return { request: step.command ?? step.name, output: body.trim(), exitCode: null, trimmed: false };
  }
  let exitCode: number | null = null;
  const end = body.indexOf(endMark);
  if (end >= 0) {
    const code = body.slice(end + endMark.length).match(/^exit code (\d+)/);
    if (code) exitCode = Number(code[1]);
    body = body.slice(0, end);
  }
  const next = body.indexOf("\n=== ");
  if (next >= 0) body = body.slice(0, next);
  // The command itself is shown as the request, so its echo is not repeated.
  const echo = step.command ? `$ ${step.command}\n` : "";
  let request = step.command ?? step.name;
  if (echo && body.startsWith(echo)) body = body.slice(echo.length);
  else {
    // Built-in tasks are labelled "detected build command"; the runner's "$ …" lines say what that was.
    const ran = body.split("\n").filter((line) => line.startsWith("$ ")).map((line) => line.slice(2));
    if (ran.length > 0) request = ran.join("\n");
    if (ran.length === 1 && body.startsWith("$ ")) body = body.includes("\n") ? body.slice(body.indexOf("\n") + 1) : "";
  }
  return { request, output: body.trim(), exitCode, trimmed };
}

export type StepState = "passed" | "failed" | "skipped" | "running" | "stopped";

export function stepState(step: CommandStep, jobActive: boolean): StepState {
  if (step.status === "completed") return step.conclusion === "failure" ? "failed" : step.conclusion === "skipped" ? "skipped" : "passed";
  return jobActive ? "running" : "stopped";
}

export interface CommandView {
  /** The steps that are commands of the run; the workflow's own setup steps are left out unless they failed. */
  steps: CommandStep[];
  state: StepState;
  /** The step the one-line row should name: the running or failed one, else the first command. */
  current: CommandStep;
}

/** A whole run shown as one thing. */
export function commandView(all: CommandStep[], jobActive: boolean): CommandView | null {
  if (all.length === 0) return null;
  const meaningful = all.filter((step) => step.command || step.conclusion === "failure");
  const steps = meaningful.length > 0 ? meaningful : [all.find((step) => step.status !== "completed") ?? all[all.length - 1]];
  const states = all.map((step) => stepState(step, jobActive));
  const state: StepState = states.includes("failed") ? "failed"
    : jobActive ? "running"
    : states.includes("stopped") ? "stopped"
    : states.every((item) => item === "skipped") ? "skipped" : "passed";
  const current = steps.find((step) => stepState(step, jobActive) === "failed")
    ?? (jobActive ? steps.find((step) => step.status !== "completed") : undefined)
    ?? steps[0];
  return { steps, state, current };
}

export interface DigestJob {
  title?: string | null;
  repo_full_name?: string | null;
  status: string;
  last_error?: string | null;
  log_tail?: string | null;
  progress?: unknown;
}

const tail = (text: string, max: number) => (text.length > max ? `…(earlier output left out)\n${text.slice(-max)}` : text);

/** Every step of a job with its command, outcome and output, sized for a model's context. */
export function jobDigest(job: DigestJob, budget = 12_000) {
  const steps = (Array.isArray(job.progress) ? job.progress : []) as CommandStep[];
  const log = typeof job.log_tail === "string" ? job.log_tail : "";
  const active = job.status === "queued" || job.status === "running";
  const failed = steps.filter((step) => step.conclusion === "failure").length;
  // Failed steps matter most, so they get three shares of the space.
  const share = Math.floor(budget / Math.max(1, steps.length + failed * 2));
  return {
    title: job.title ?? null,
    repository: job.repo_full_name ?? null,
    status: job.status,
    finished: !active,
    lastError: job.last_error ?? null,
    steps: steps.map((step) => {
      const result = stepOutput(log, step);
      const state = stepState(step, active);
      return { name: step.name, state, command: result.request.slice(0, 600), exitCode: result.exitCode, output: tail(result.output, state === "failed" ? share * 3 : share) };
    }),
    // Output that no step claims (older runners) is still given.
    ...(steps.length === 0 && log ? { output: tail(log, budget) } : {}),
  };
}
