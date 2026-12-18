export type SelfHealStatus =
  | "planning"
  | "running_checks"
  | "diagnosing"
  | "patching"
  | "visual_review"
  | "verified_ready"
  | "needs_attention";

export interface SelfHealIteration {
  attempt: number;
  phase: SelfHealStatus;
  summary: string;
  jobId?: string;
  failureSignature?: string;
  visualVerdict?: string;
  patchPreview?: string;
  timestamp: string;
}

export interface SelfHealLoopRecord {
  id: string;
  userId: string;
  repoFullName: string;
  branchName: string;
  goal: string;
  status: SelfHealStatus;
  iteration: number;
  maxIterations: number;
  latestCommandJobId?: string | null;
  iterations: SelfHealIteration[];
  visualVerdict?: string | null;
  learnedPlaybookId?: string | null;
  preparedDiffSummary?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export const MAX_SELF_HEAL_ITERATIONS = 3;

export function extractFailureDiagnostics(rawLog: string, maxChars = 2_400): {
  signature: string;
  excerpt: string;
} {
  const clean = String(rawLog ?? "").replace(/\u001b\[[0-9;]*m/g, "").trim();
  if (!clean) {
    return { signature: "Command execution failed without log output", excerpt: "" };
  }
  const lines = clean.split(/\r?\n/);
  const errorLine =
    lines.find((l) => /(AssertionError|TypeError|SyntaxError|ReferenceError|error TS\d+|ERR!|FAILED STEP|Build error|Module not found)/i.test(l)) ??
    lines.find((l) => /\berror\b|\bfailed\b/i.test(l)) ??
    lines[lines.length - 1] ??
    "";
  const idx = Math.max(0, lines.indexOf(errorLine) - 4);
  const excerpt = lines.slice(idx, idx + 36).join("\n").slice(0, maxChars);
  return {
    signature: errorLine.trim().slice(0, 180) || "Build or test failure",
    excerpt,
  };
}

export function canContinueSelfHeal(iteration: number, maxIterations = MAX_SELF_HEAL_ITERATIONS): boolean {
  return Number.isInteger(iteration) && iteration >= 1 && iteration < Math.min(5, Math.max(1, maxIterations));
}
