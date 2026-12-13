// KYVORIX AI — task-specific verification of a finished background mission (Revision 2, AG-11).
// A mission worker has read-only tools only (no shell/deploy), so "passed" may only mean: every step produced a
// substantive, non-refusal result, nothing claims an external action that could not have happened, the plan
// ends with a review step, and the deliverable is not an empty compilation. Pure, so it can be verified directly.

export interface MissionToolRunLike { name: string; failed: boolean; status?: string }
export interface MissionStepLike { title: string; output: string; completedAt?: string; toolRuns?: MissionToolRunLike[]; acceptance?: "met" | "partial" | "not_met" | "unreported" }

export interface MissionStepEvidence {
  step: number;
  title: string;
  chars: number;
  substantive: boolean;
  refusal: boolean;
  /** Claims such as "I ran the tests" / "I deployed" / "I browsed" that this worker cannot have done. */
  unsupportedActionClaim: boolean;
  kind: "model_generated";
  source: "mission_worker_model";
  /** "content_only": nothing independent backs the text. "tool_evidenced": at least one read-only tool call succeeded. */
  verificationLevel: "content_only" | "tool_evidenced";
  /** Always false: this worker has no shell, test runner or deployment access. */
  externalActionsVerified: false;
  /** Real read-only tool calls made by this step, and how many of them failed. */
  toolCalls: number;
  toolFailures: number;
}

export interface MissionCheck { name: string; passed: boolean }

export interface MissionVerification {
  status: "passed" | "attention";
  /** "tool-evidenced": at least one step used a real read-only tool. "output-only": structure/content checks only. */
  evidenceLevel: "tool-evidenced" | "output-only";
  checkedAt: string;
  checks: MissionCheck[];
  evidence: MissionStepEvidence[];
  note: string;
}

const REVIEW_TITLE = /verif|review|quality|check|validate|audit/i;
const REFUSAL = /^(?:i(?:'m| am)? (?:sorry|unable|not able)|i (?:cannot|can't|can not|won't)|as an ai\b)/i;
// Claims about actions this worker can never perform (it has no shell, deployment or write tools).
const ALWAYS_UNSUPPORTED_CLAIM = /\b(?:i|we)(?:'ve| have)?\s+(?:just\s+)?(?:ran|run|executed|deployed|pushed|merged|installed|tested)\b[^.\n]{0,80}\b(?:tests?|build|deployment|website|repo(?:sitory)?|database|server|commands?|pages?|url|branch|code)\b/i;
// Claims about reading things: only supported when the step really made a successful read-only tool call.
const NEEDS_TOOL_CLAIM = /\b(?:i|we)(?:'ve| have)?\s+(?:just\s+)?(?:browsed|visited|fetched|cloned|queried|searched|read)\b[^.\n]{0,80}\b(?:website|repo(?:sitory)?|pages?|url|branch|code|files?|web|sources?)\b/i;

export function stepEvidence(step: number, item: MissionStepLike): MissionStepEvidence {
  const text = String(item.output ?? "");
  const trimmed = text.trim();
  const runs = Array.isArray(item.toolRuns) ? item.toolRuns : [];
  const okRuns = runs.filter((run) => !run.failed).length;
  return {
    step,
    title: String(item.title ?? "").slice(0, 120),
    chars: trimmed.length,
    substantive: trimmed.length >= 40,
    refusal: REFUSAL.test(trimmed),
    unsupportedActionClaim: ALWAYS_UNSUPPORTED_CLAIM.test(trimmed) || (okRuns === 0 && NEEDS_TOOL_CLAIM.test(trimmed)),
    kind: "model_generated",
    source: "mission_worker_model",
    verificationLevel: okRuns > 0 ? "tool_evidenced" : "content_only",
    externalActionsVerified: false,
    toolCalls: runs.length,
    toolFailures: runs.length - okRuns,
  };
}

export function verifyMission(planTitles: string[], results: MissionStepLike[], compiledResult: string | null, now = new Date()): MissionVerification {
  const evidence = results.map((item, index) => stepEvidence(index + 1, item));
  const complete = planTitles.length > 0 && results.length === planTitles.length;
  const toolCalls = evidence.reduce((sum, item) => sum + item.toolCalls, 0);
  const toolFailures = evidence.reduce((sum, item) => sum + item.toolFailures, 0);
  const evidenceLevel = toolCalls - toolFailures > 0 ? "tool-evidenced" as const : "output-only" as const;
  const checks: MissionCheck[] = [
    { name: "Every planned step has a result", passed: complete },
    { name: "Every step result is substantive", passed: complete && evidence.every((item) => item.substantive) },
    { name: "No step is a refusal or an empty apology", passed: evidence.every((item) => !item.refusal) },
    { name: "Tool calls did not mostly fail", passed: toolCalls === 0 || toolFailures * 2 <= toolCalls },
    { name: "No step claims an action it has no evidence for", passed: evidence.every((item) => !item.unsupportedActionClaim) },
    { name: "No step reported its own acceptance criteria as not met (self-reported by the model)", passed: results.every((item) => item.acceptance !== "not_met") },
    { name: "Final quality-review step is present", passed: REVIEW_TITLE.test(planTitles[planTitles.length - 1] ?? "") },
    { name: "The compiled deliverable is not empty", passed: compiledResult === null || compiledResult.trim().length >= 80 },
  ];
  return {
    status: checks.every((check) => check.passed) ? "passed" : "attention",
    evidenceLevel,
    checkedAt: now.toISOString(),
    checks,
    evidence,
    note: evidenceLevel === "tool-evidenced"
      ? `These checks cover the deliverable structure and ${toolCalls - toolFailures} successful read-only tool call(s) (${toolFailures} failed). No tests, builds or deployments were run.`
      : "Content-only verification: step outputs are model-generated records, not independent external evidence. No tools succeeded, and no tests, builds, deployments or live research were performed.",
  };
}
