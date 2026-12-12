// KYVORIX AI — task-specific verification of a finished background mission (Revision 2, AG-11).
// A mission worker has no browsing, repository or shell access, so "passed" may only mean: every step produced a
// substantive, non-refusal result, nothing claims an external action that could not have happened, the plan
// ends with a review step, and the deliverable is not an empty compilation. Pure, so it can be verified directly.

export interface MissionStepLike { title: string; output: string; completedAt?: string }

export interface MissionStepEvidence {
  step: number;
  title: string;
  chars: number;
  substantive: boolean;
  refusal: boolean;
  /** Claims such as "I ran the tests" / "I deployed" / "I browsed" that this worker cannot have done. */
  unsupportedActionClaim: boolean;
}

export interface MissionCheck { name: string; passed: boolean }

export interface MissionVerification {
  status: "passed" | "attention";
  checkedAt: string;
  checks: MissionCheck[];
  evidence: MissionStepEvidence[];
  note: string;
}

const REVIEW_TITLE = /verif|review|quality|check|validate|audit/i;
const REFUSAL = /^(?:i(?:'m| am)? (?:sorry|unable|not able)|i (?:cannot|can't|can not|won't)|as an ai\b)/i;
const ACTION_CLAIM = /\b(?:i|we)(?:'ve| have)?\s+(?:just\s+)?(?:ran|run|executed|deployed|pushed|merged|installed|browsed|visited|fetched|cloned|queried|tested)\b[^.\n]{0,80}\b(?:tests?|build|deployment|website|repo(?:sitory)?|database|server|commands?|pages?|url|branch|code)\b/i;

export function stepEvidence(step: number, item: MissionStepLike): MissionStepEvidence {
  const text = String(item.output ?? "");
  const trimmed = text.trim();
  return {
    step,
    title: String(item.title ?? "").slice(0, 120),
    chars: trimmed.length,
    substantive: trimmed.length >= 40,
    refusal: REFUSAL.test(trimmed),
    unsupportedActionClaim: ACTION_CLAIM.test(trimmed),
  };
}

export function verifyMission(planTitles: string[], results: MissionStepLike[], compiledResult: string | null, now = new Date()): MissionVerification {
  const evidence = results.map((item, index) => stepEvidence(index + 1, item));
  const complete = planTitles.length > 0 && results.length === planTitles.length;
  const checks: MissionCheck[] = [
    { name: "Every planned step has a result", passed: complete },
    { name: "Every step result is substantive", passed: complete && evidence.every((item) => item.substantive) },
    { name: "No step is a refusal or an empty apology", passed: evidence.every((item) => !item.refusal) },
    { name: "No step claims an external action this worker cannot perform", passed: evidence.every((item) => !item.unsupportedActionClaim) },
    { name: "Final quality-review step is present", passed: REVIEW_TITLE.test(planTitles[planTitles.length - 1] ?? "") },
    { name: "The compiled deliverable is not empty", passed: compiledResult === null || compiledResult.trim().length >= 80 },
  ];
  return {
    status: checks.every((check) => check.passed) ? "passed" : "attention",
    checkedAt: now.toISOString(),
    checks,
    evidence,
    note: "These checks validate the generated deliverable and its step structure. They do not claim external repository tests, deployments, or live research were performed.",
  };
}
