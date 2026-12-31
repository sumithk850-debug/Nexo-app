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
