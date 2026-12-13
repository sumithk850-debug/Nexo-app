// KYVORIX AI — single source of truth for the Mission Worker time budget (Revision 3).
// app/api/internal/mission-worker/route.ts must export `maxDuration` equal to MISSION_MAX_DURATION_SECONDS
// (Next.js needs a literal there, so scripts/verify-durable-missions.ts compares them), and docs/durable-mission-agent.md
// quotes these numbers. Change them here first, then everywhere the test points.

export const MISSION_MAX_DURATION_SECONDS = 55;
/** Hard limit for one plain model call (planner, or fallback without tools). */
export const MISSION_MODEL_TIMEOUT_MS = 16_000;
/** Budget for one tool-using step (model rounds + read-only tool calls together). */
export const MISSION_TOOL_STEP_BUDGET_MS = 32_000;
/** Time that must remain before a fallback model call is even attempted. */
export const MISSION_MIN_FALLBACK_MS = 6_000;
/** Lease the claim function gives a worker (must exceed the function's maxDuration). */
export const MISSION_LEASE_SECONDS = 90;

/** Milliseconds left of the function budget, never negative. */
export function remainingBudgetMs(startedAt: number, now = Date.now()): number {
  return Math.max(0, MISSION_MAX_DURATION_SECONDS * 1000 - 4_000 - (now - startedAt));
}
