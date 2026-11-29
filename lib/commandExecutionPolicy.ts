/**
 * KYVORIX shared command-execution policy.
 *
 * This registry deliberately exposes named development tasks rather than
 * accepting model-authored shell strings. The runner enforces the same list.
 */
export const COMMAND_EXECUTION_MAX_MINUTES = 240;

export const ENVIRONMENT_ACCESS_DISABLED_MESSAGE =
  "මෙම කාර්යය සම්පූර්ණ කිරීමට Environment Access අවශ්‍යයි. Settings → Environment Access වෙත ගොස් එය ON කරන්න. එවිට මට අවශ්‍ය commands ආරක්ෂිත සීමාවන් තුළ ක්‍රියාත්මක කර කාර්යය සත්‍යාපනය කළ හැකියි.";

export const COMMAND_TASKS = {
  build: { label: "Build project", command: "pnpm build" },
  lint: { label: "Run lint checks", command: "pnpm lint" },
  "live-progress": { label: "Verify live progress", command: "pnpm test:live-progress" },
  "action-engine": { label: "Verify Action Engine", command: "pnpm test:action-engine" },
  "durable-missions": { label: "Verify durable missions", command: "pnpm test:durable-missions" },
  "git-status": { label: "Inspect Git status", command: "git status --short" },
  "diff-check": { label: "Check patch whitespace", command: "git diff --check" },
} as const;

export type CommandTaskId = keyof typeof COMMAND_TASKS;

export function isCommandTaskId(value: unknown): value is CommandTaskId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(COMMAND_TASKS, value);
}

export function normalizeCommandTasks(value: unknown): CommandTaskId[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 7) return null;
  const tasks: CommandTaskId[] = [];
  for (const item of value) {
    if (!isCommandTaskId(item) || tasks.includes(item)) return null;
    tasks.push(item);
  }
  return tasks;
}

export function isEnvironmentAccessEnabled(value: unknown): boolean {
  return value === true;
}

export function getCommandDeadline(startedAt: Date | string): Date {
  const start = startedAt instanceof Date ? startedAt.getTime() : Date.parse(startedAt);
  if (!Number.isFinite(start)) throw new Error("A valid task start time is required.");
  return new Date(start + COMMAND_EXECUTION_MAX_MINUTES * 60_000);
}

export function isCommandDeadlineExceeded(now: Date | string, deadline: Date | string): boolean {
  const current = now instanceof Date ? now.getTime() : Date.parse(now);
  const limit = deadline instanceof Date ? deadline.getTime() : Date.parse(deadline);
  if (!Number.isFinite(current) || !Number.isFinite(limit)) return true;
  return current >= limit;
}
