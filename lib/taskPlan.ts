// KYVORIX AI — checklist the model keeps for work that needs many tools. Pure and dependency-free.
// The model decides whether a plan is needed and what goes in it; the server only keeps it honest:
// it does not let the tool loop finish quietly while items are still open.

export type TaskPlanStatus = "pending" | "in_progress" | "done" | "skipped";
export interface TaskPlanItem { title: string; status: TaskPlanStatus; note?: string }

export const TASK_PLAN_TOOL_NAME = "kyvorix_task_plan";
export const TASK_PLAN_MAX_ITEMS = 25;
export const TASK_PLAN_MAX_REMINDERS = 3;
export const TASK_PLAN_MAX_CALLS = 24;
export const TASK_PLAN_MAX_ROUNDS = 18;
/** Checklist updates have their own allowance, so ticking items off never uses up the calls meant for real work. */
export const TASK_PLAN_MAX_UPDATES = 30;

const STATUSES: readonly TaskPlanStatus[] = ["pending", "in_progress", "done", "skipped"];

export function normalizeTaskPlan(raw: unknown): TaskPlanItem[] {
  if (!Array.isArray(raw)) return [];
  const items: TaskPlanItem[] = [];
  for (const value of raw.slice(0, TASK_PLAN_MAX_ITEMS)) {
    if (!value || typeof value !== "object") continue;
    const record = value as Record<string, unknown>;
    const title = typeof record.title === "string" ? record.title.replace(/\s+/g, " ").trim().slice(0, 160) : "";
    if (!title) continue;
    const status = STATUSES.includes(record.status as TaskPlanStatus) ? (record.status as TaskPlanStatus) : "pending";
    const note = typeof record.note === "string" ? record.note.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    // A skipped item without a reason is still open work.
    items.push({ title, status: status === "skipped" && !note ? "pending" : status, ...(note ? { note } : {}) });
  }
  return items;
}

export function unfinishedPlanItems(items: readonly TaskPlanItem[]): TaskPlanItem[] {
  return items.filter((item) => item.status === "pending" || item.status === "in_progress");
}

export function planReminder(items: readonly TaskPlanItem[]): string {
  return "Your task plan still has unfinished items:\n" + unfinishedPlanItems(items).map((item) => `- ${item.title}`).join("\n")
    + `\nRun the tools needed for them now, then update ${TASK_PLAN_TOOL_NAME}. Mark an item done only after its result was actually returned. If an item cannot be done, mark it skipped with the reason in note.`;
}

export function unfinishedPlanNotice(items: readonly TaskPlanItem[]): string {
  const open = unfinishedPlanItems(items);
  const skipped = items.filter((item) => item.status === "skipped");
  if (open.length === 0 && skipped.length === 0) return "";
  return "\n\nTASK PLAN STATUS: These items were NOT completed. Say so clearly to the user and never present them as done:\n"
    + [...open.map((item) => `- not done: ${item.title}`), ...skipped.map((item) => `- skipped: ${item.title} (${item.note})`)].join("\n");
}

/** Compact JSON form that travels on the tool event, so the chat can draw the checklist live and after a reload. */
export function encodeTaskPlan(raw: unknown): string | undefined {
  const items = normalizeTaskPlan(raw).map((item) => ({ ...item, title: item.title.slice(0, 120), ...(item.note ? { note: item.note.slice(0, 120) } : {}) }));
  return items.length ? JSON.stringify(items) : undefined;
}

export function decodeTaskPlan(value: unknown): TaskPlanItem[] {
  if (typeof value !== "string" || value.length > 12_000) return [];
  try {
    return normalizeTaskPlan(JSON.parse(value));
  } catch {
    return [];
  }
}

/** The newest checklist among a reply's tool events. */
export function latestPlanFromEvents(events: readonly { createdAt: number; details?: Record<string, unknown> }[]): TaskPlanItem[] {
  let plan: TaskPlanItem[] = [];
  let newest = -Infinity;
  for (const event of events) {
    if (event.createdAt < newest) continue;
    const items = decodeTaskPlan(event.details?.plan);
    if (items.length) { plan = items; newest = event.createdAt; }
  }
  return plan;
}
