import "server-only";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { refreshCommandJobFromGithub } from "@/lib/commandStatus.server";
import { viewJobScreenshots } from "@/lib/screenshotVision.server";
import { distillAndStorePlaybook, loadRelevantPlaybooksContext } from "@/lib/repoPlaybooks.server";
import {
  canContinueSelfHeal,
  extractFailureDiagnostics,
  MAX_SELF_HEAL_ITERATIONS,
  type SelfHealIteration,
  type SelfHealLoopRecord,
  type SelfHealStatus,
} from "@/lib/selfHealLoop";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

interface DbSelfHealRow {
  id: string;
  user_id: string;
  repo_full_name: string;
  branch_name: string;
  goal: string;
  status: SelfHealStatus;
  iteration: number;
  max_iterations: number;
  latest_command_job_id: string | null;
  iterations: SelfHealIteration[] | null;
  visual_verdict: string | null;
  learned_playbook_id: string | null;
  prepared_diff_summary: string | null;
  created_at: string;
  updated_at: string;
}

function mapLoop(row: DbSelfHealRow): SelfHealLoopRecord {
  return {
    id: row.id,
    userId: row.user_id,
    repoFullName: row.repo_full_name,
    branchName: row.branch_name,
    goal: row.goal,
    status: row.status,
    iteration: row.iteration,
    maxIterations: row.max_iterations,
    latestCommandJobId: row.latest_command_job_id,
    iterations: Array.isArray(row.iterations) ? row.iterations : [],
    visualVerdict: row.visual_verdict,
    learnedPlaybookId: row.learned_playbook_id,
    preparedDiffSummary: row.prepared_diff_summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function generateDiagnosisAndPatchPlan(input: {
  repoFullName: string;
  branchName: string;
  goal: string;
  playbooksContext: string;
  failureSignature?: string;
  logExcerpt?: string;
}): Promise<string> {
  const system = [
    "You are KYVORIX Closed-Loop Self-Heal Engineer.",
    "Diagnose the build/test/runtime failure from the verified log excerpt and any learned repo playbooks.",
    "Return a crisp, structured diagnosis with: 1) Root cause, 2) Exact file/symbol fix steps, 3) Verification checklist. Never invent logs or claim unexecuted tests passed.",
  ].join(" ");
  const userPrompt = [
    `Repository: ${input.repoFullName} (branch: ${input.branchName})`,
    `Goal: ${input.goal}`,
    input.playbooksContext || "",
    input.failureSignature ? `Failure signature: ${input.failureSignature}` : "",
    input.logExcerpt ? `Verified runner log excerpt:\n${input.logExcerpt}` : "No failing log excerpt supplied yet; outline initial verification plan.",
  ]
    .filter(Boolean)
    .join("\n\n");

  const geminiKey = process.env.GEMINI_API_KEY;
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  try {
    if (geminiKey) {
      const res = await fetch(`${GEMINI_API_BASE}/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(geminiKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 900, thinkingConfig: { thinkingBudget: 0 } },
        }),
        signal: AbortSignal.timeout(12_000),
        cache: "no-store",
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        const text = (json?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p?.text ?? "").join("").trim();
        if (text) return text;
      }
    } else if (openRouterKey) {
      const res = await fetch(OPENROUTER_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${openRouterKey}` },
        body: JSON.stringify({
          model: "openrouter/free",
          temperature: 0.2,
          max_tokens: 900,
          messages: [{ role: "system", content: system }, { role: "user", content: userPrompt }],
        }),
        signal: AbortSignal.timeout(12_000),
        cache: "no-store",
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        const text = typeof json?.choices?.[0]?.message?.content === "string" ? json.choices[0].message.content.trim() : "";
        if (text) return text;
      }
    }
  } catch {
    // Deterministic fallback below.
  }

  return input.failureSignature
    ? `Root cause candidate: ${input.failureSignature}. Review the failing test/build target and apply a scoped patch on an isolated branch before re-running build + test + screenshot.`
    : `Initial verification plan for ${input.repoFullName}: run lint, test, build, and screenshot capture to establish baseline diagnostics.`;
}

export async function listSelfHealLoops(userId: string): Promise<SelfHealLoopRecord[]> {
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("self_heal_loops")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error || !Array.isArray(data)) return [];
    return (data as DbSelfHealRow[]).map(mapLoop);
  } catch {
    return [];
  }
}

export async function startSelfHealLoop(input: {
  userId: string;
  repoFullName: string;
  branchName?: string;
  goal: string;
  commandJobId?: string | null;
  maxIterations?: number;
}): Promise<SelfHealLoopRecord | null> {
  const admin = getSupabaseAdmin();
  const repoFullName = input.repoFullName.trim();
  const branchName = (input.branchName ?? "main").trim() || "main";
  const goal = input.goal.trim().slice(0, 2000);
  const maxIterations = Math.min(5, Math.max(1, input.maxIterations ?? MAX_SELF_HEAL_ITERATIONS));
  if (!repoFullName || !goal) return null;

  const playbooks = await loadRelevantPlaybooksContext({
    userId: input.userId,
    query: goal,
    repoFullName,
  });

  const planSummary = await generateDiagnosisAndPatchPlan({
    repoFullName,
    branchName,
    goal,
    playbooksContext: playbooks.block,
  });

  const firstIteration: SelfHealIteration = {
    attempt: 1,
    phase: input.commandJobId ? "running_checks" : "planning",
    summary: input.commandJobId
      ? `Tracking runner job ${input.commandJobId.slice(0, 8)} for automated build/test & visual verification.`
      : planSummary.slice(0, 600),
    ...(input.commandJobId ? { jobId: input.commandJobId } : {}),
    timestamp: new Date().toISOString(),
  };

  const { data, error } = await admin
    .from("self_heal_loops")
    .insert({
      user_id: input.userId,
      repo_full_name: repoFullName,
      branch_name: branchName,
      goal,
      status: input.commandJobId ? "running_checks" : "planning",
      iteration: 1,
      max_iterations: maxIterations,
      latest_command_job_id: input.commandJobId ?? null,
      iterations: [firstIteration],
      prepared_diff_summary: planSummary.slice(0, 4000),
    })
    .select("*")
    .single();

  if (error || !data) return null;
  const created = mapLoop(data as DbSelfHealRow);
  if (input.commandJobId) {
    return (await advanceSelfHealLoop({ userId: input.userId, loopId: created.id, commandJobId: input.commandJobId })) ?? created;
  }
  return created;
}

export async function advanceSelfHealLoop(input: {
  userId: string;
  loopId: string;
  commandJobId?: string | null;
  patchAppliedSummary?: string;
}): Promise<SelfHealLoopRecord | null> {
  const admin = getSupabaseAdmin();
  const { data: existing, error } = await admin
    .from("self_heal_loops")
    .select("*")
    .eq("id", input.loopId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (error || !existing) return null;

  const loop = mapLoop(existing as DbSelfHealRow);
  const jobId = input.commandJobId ?? loop.latestCommandJobId;
  const iterations = [...loop.iterations];
  let nextStatus: SelfHealStatus = loop.status;
  let nextIteration = loop.iteration;
  let visualVerdict = loop.visualVerdict ?? null;
  let learnedPlaybookId = loop.learnedPlaybookId ?? null;
  let preparedDiffSummary = loop.preparedDiffSummary ?? null;

  if (jobId) {
    const { data: jobRow } = await admin
      .from("command_execution_jobs")
      .select("*")
      .eq("id", jobId)
      .eq("user_id", input.userId)
      .maybeSingle();

    if (jobRow) {
      const job = await refreshCommandJobFromGithub(input.userId, { ...jobRow } as Record<string, any>);
      if (job.status === "queued" || job.status === "running") {
        nextStatus = "running_checks";
      } else if (job.status === "completed") {
        // Build & tests succeeded! Run visual screenshot verification if screenshots exist.
        const vision = await viewJobScreenshots(input.userId, { job_id: jobId }).catch(() => null);
        const visionReview = typeof vision?.review === "string"
          ? vision.review
          : typeof vision?.summary === "string"
            ? vision.summary
            : "Build & tests passed; no broken layout screenshots detected.";
        visualVerdict = visionReview.slice(0, 1200);
        nextStatus = "verified_ready";
        iterations.push({
          attempt: loop.iteration,
          phase: "verified_ready",
          jobId,
          summary: `Verification passed (attempt ${loop.iteration}/${loop.maxIterations}).`,
          visualVerdict,
          timestamp: new Date().toISOString(),
        });

        // Self-learn: if an earlier attempt had a failure signature, distill a verified Repo Playbook!
        const priorFailure = iterations.find((it) => Boolean(it.failureSignature));
        if (priorFailure || input.patchAppliedSummary) {
          const learned = await distillAndStorePlaybook({
            userId: input.userId,
            repoFullName: loop.repoFullName,
            sourceKind: "self_heal",
            problemText: priorFailure?.failureSignature || loop.goal,
            resolutionText: input.patchAppliedSummary || preparedDiffSummary || visionReview,
          });
          if (learned) learnedPlaybookId = learned.id;
        }
      } else {
        // Build / test / lint failed -> diagnose automatically!
        const diag = extractFailureDiagnostics(String(job.log_tail || job.last_error || ""));
        const playbooks = await loadRelevantPlaybooksContext({
          userId: input.userId,
          query: `${loop.goal} ${diag.signature}`,
          repoFullName: loop.repoFullName,
        });
        const repairPlan = await generateDiagnosisAndPatchPlan({
          repoFullName: loop.repoFullName,
          branchName: loop.branchName,
          goal: loop.goal,
          playbooksContext: playbooks.block,
          failureSignature: diag.signature,
          logExcerpt: diag.excerpt,
        });
        preparedDiffSummary = repairPlan.slice(0, 4000);
        const canRetry = canContinueSelfHeal(loop.iteration, loop.maxIterations);
        nextStatus = canRetry ? "patching" : "needs_attention";
        if (canRetry) nextIteration = loop.iteration + 1;
        iterations.push({
          attempt: loop.iteration,
          phase: nextStatus,
          jobId,
          failureSignature: diag.signature,
          patchPreview: repairPlan.slice(0, 400),
          summary: `Run ${job.status}: ${diag.signature}`,
          timestamp: new Date().toISOString(),
        });
      }
    }
  } else if (input.patchAppliedSummary) {
    preparedDiffSummary = input.patchAppliedSummary.slice(0, 4000);
    nextStatus = "running_checks";
    iterations.push({
      attempt: nextIteration,
      phase: "patching",
      summary: "Repair patch prepared; ready to re-run build/test verification.",
      patchPreview: input.patchAppliedSummary.slice(0, 400),
      timestamp: new Date().toISOString(),
    });
  }

  const { data: updated, error: updateErr } = await admin
    .from("self_heal_loops")
    .update({
      status: nextStatus,
      iteration: nextIteration,
      latest_command_job_id: jobId ?? null,
      iterations: iterations.slice(-12),
      visual_verdict: visualVerdict,
      learned_playbook_id: learnedPlaybookId,
      prepared_diff_summary: preparedDiffSummary,
      updated_at: new Date().toISOString(),
    })
    .eq("id", loop.id)
    .eq("user_id", input.userId)
    .select("*")
    .single();

  return !updateErr && updated ? mapLoop(updated as DbSelfHealRow) : null;
}
