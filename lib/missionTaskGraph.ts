// KYVORIX AI — durable task graph helpers for the Mission Worker (Rev3 phase 2). Pure: no I/O, so it is tested directly.
// A plan step has a title, an instruction, optional acceptance criteria and optional dependencies (earlier steps only).
// Steps still run one per worker invocation in order; dependencies decide which earlier outputs a step sees in full.

import { createHash } from "node:crypto";

export interface MissionStep {
  title: string;
  instruction: string;
  acceptance?: string;
  /** 0-based indexes of earlier steps this step builds on. */
  dependsOn?: number[];
}

export const MAX_PLAN_STEPS = 5;

/** Cleans one raw planner object. Unknown keys are dropped; dependencies may only point backwards. */
export function normalizeStep(raw: Record<string, unknown>, index: number): MissionStep | null {
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 100) : "";
  const instruction = typeof raw.instruction === "string" ? raw.instruction.trim().slice(0, 1800) : "";
  if (!title || !instruction) return null;
  const acceptance = typeof raw.acceptance === "string" && raw.acceptance.trim() ? raw.acceptance.trim().slice(0, 400) : undefined;
  const requested = Array.isArray(raw.dependsOn) ? raw.dependsOn : Array.isArray(raw.depends_on) ? raw.depends_on : [];
  const dependsOn = [...new Set(requested.filter((value): value is number => Number.isInteger(value) && value >= 0 && value < index))].slice(0, 4);
  return { title, instruction, ...(acceptance ? { acceptance } : {}), ...(dependsOn.length ? { dependsOn } : {}) };
}

/** The closing review step depends on everything before it. */
export function reviewStep(previousCount: number): MissionStep {
  return {
    title: "Quality review and verification",
    instruction: "Review the previous outputs against the original request. Identify gaps, contradictions, unsupported claims, and missing deliverables. Produce a clear final quality review and correct issues that can be corrected from the provided context. Never claim that external actions, tests, deployments, or live research occurred unless evidence is present in the supplied context.",
    acceptance: "Every earlier step's acceptance criteria are checked and any gap is named.",
    dependsOn: Array.from({ length: previousCount }, (_, index) => index).slice(0, 4),
  };
}

/** Steps whose dependencies are all finished (used to pick the next step; today the order is the plan order). */
export function dependenciesSatisfied(step: MissionStep, doneCount: number): boolean {
  return (step.dependsOn ?? []).every((index) => index < doneCount);
}

/** Earlier results the step sees: dependencies in full, everything else shortened. Bounded in total size. */
export function buildStepContext(
  plan: MissionStep[],
  results: Array<{
    title: string;
    output: string;
    toolRuns?: Array<{ name: string; failed: boolean; status: string; summary: string }>;
  }>,
  stepIndex: number,
  maxChars = 14_000
): string {
  const dependencies = new Set(plan[stepIndex]?.dependsOn ?? []);
  const parts = results.slice(0, stepIndex).map((item, index) => {
    // Keep non-dependency output compact; dependency output retains the larger context window.
    const limit = dependencies.has(index) ? 3_200 : 700;
    const toolSummary = Array.isArray(item.toolRuns) && item.toolRuns.length > 0
      ? "\nVerified tool runs:\n" + item.toolRuns.slice(0, 12).map((run) => {
          const summaryLimit = dependencies.has(index) ? 900 : 350;
          return `- ${run.name} [${run.status}${run.failed ? ", failed" : ""}]: ${run.summary.slice(0, summaryLimit)}`;
        }).join("\n")
      : "";
    return `Step ${index + 1}: ${item.title}${dependencies.has(index) ? " (dependency)" : ""}\n${item.output.slice(0, limit)}${toolSummary}`;
  });
  return parts.join("\n\n").slice(-maxChars);
}

export type AcceptanceVerdict = "met" | "partial" | "not_met" | "unreported";

/** The step is asked to end with "ACCEPTANCE: met|partially met|not met"; this is self-reported by the model. */
export function parseAcceptance(output: string): { verdict: AcceptanceVerdict; text: string } {
  const match = /(?:^|\n)\s*ACCEPTANCE\s*:\s*(not met|partially met|partial|met)\b[^\n]*\s*$/i.exec(output);
  if (!match) return { verdict: "unreported", text: output.trim() };
  const word = match[1].toLowerCase();
  const verdict: AcceptanceVerdict = word === "met" ? "met" : word === "not met" ? "not_met" : "partial";
  return { verdict, text: output.slice(0, match.index).trim() };
}

export function outputSha256(output: string): string {
  return createHash("sha256").update(output).digest("hex");
}

export interface TaskRowInput { missionId: string; userId: string; plan: MissionStep[] }

export function taskRows({ missionId, userId, plan }: TaskRowInput) {
  return plan.map((step, index) => ({
    mission_id: missionId,
    user_id: userId,
    step_index: index,
    title: step.title.slice(0, 120),
    depends_on: step.dependsOn ?? [],
    acceptance: step.acceptance ?? null,
    allowed_tools: [] as string[],
    status: "pending",
  }));
}
