import { verifyMission, stepEvidence, type MissionStepEvidence } from "@/lib/missionVerification";
import { normalizeStep, reviewStep, buildStepContext, parseAcceptance, outputSha256, taskRows, MAX_PLAN_STEPS, type MissionStep } from "@/lib/missionTaskGraph";
import { startSpan } from "@/lib/agentTrace";
import { runMissionToolStep, ProviderQuotaError } from "@/lib/agentSdk.server";
import { MISSION_MODEL_TIMEOUT_MS, MISSION_TOOL_STEP_BUDGET_MS, MISSION_MIN_FALLBACK_MS, MISSION_LEASE_SECONDS, remainingBudgetMs } from "@/lib/missionRuntimeContract";
import { after, NextRequest, NextResponse } from "next/server";
import { createHmac } from "node:crypto";
import { createMissionWorkerSignature, verifyMissionWorkerSignature } from "@/lib/missionWorkerAuth";
import {
  CHECKPOINT_RESUME_COOLDOWN_MS,
  MAX_CHECKPOINT_RESUME_CYCLES,
  computeProgressHash,
} from "@/lib/checkpointSupervisor";
import { saveExecutionCheckpoint } from "@/lib/checkpointStore.server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { decideIntent } from "@/lib/intentRouter.server";
import { runParallelSubAgents } from "@/lib/subAgentOrchestrator.server";
import { distillAndStorePlaybook, loadRelevantPlaybooksContext } from "@/lib/repoPlaybooks.server";

export const runtime = "nodejs";
export const maxDuration = 55;

type StoredToolRun = { name: string; failed: boolean; status: string; summary: string };
type StepResult = { title: string; output: string; completedAt: string; evidence?: MissionStepEvidence; toolRuns?: StoredToolRun[]; acceptance?: "met" | "partial" | "not_met" | "unreported"; recovered?: boolean };
type MissionJob = {
  id: string;
  user_id: string;
  title: string;
  prompt: string;
  status: string;
  plan: MissionStep[];
  current_step: number;
  step_results: StepResult[];
  attempt_count: number;
  max_attempts: number;
  last_error?: string | null;
  lease_token: string;
  cancel_requested: boolean;
};

const MODEL_CANDIDATES = [
  "openrouter/free",
  "google/gemma-4-31b-it:free",
  "openai/gpt-oss-20b:free",
];
const MAX_OUTPUT_CHARS = 9000;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

function safeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

function extractMessageContent(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const choices = (payload as { choices?: Array<{ message?: { content?: unknown } }> }).choices;
  const content = choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (part && typeof part === "object" && "text" in part && typeof part.text === "string") return part.text;
      return "";
    }).join("\n").trim();
  }
  return "";
}

function retryAfterSeconds(response: Response): number {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3_600) : 120;
}

/** Plain model call (no tools). `startedAt` keeps every attempt inside the function's time budget. */
async function callModel(system: string, user: string, maxTokens = 1400, startedAt = Date.now()): Promise<string> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("The server-side AI provider is not configured.");

  let lastFailure = "No configured model returned a response.";
  let attempts = 0;
  let quotaHits = 0;
  let quotaWait = 120;
  for (const model of MODEL_CANDIDATES) {
    const remaining = remainingBudgetMs(startedAt);
    if (remaining < MISSION_MIN_FALLBACK_MS) break;
    attempts += 1;
    try {
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://nexo-app-hasith-s-projects3.vercel.app",
          "X-Title": "KYVORIX AI Mission Worker",
        },
        body: JSON.stringify({
          model,
          temperature: 0.25,
          max_tokens: maxTokens,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
        signal: AbortSignal.timeout(Math.min(MISSION_MODEL_TIMEOUT_MS, remaining)),
        cache: "no-store",
      });

      if (!response.ok) {
        if (response.status === 429) { quotaHits += 1; quotaWait = Math.max(quotaWait, retryAfterSeconds(response)); }
        lastFailure = `AI provider returned HTTP ${response.status} for model ${model}.`;
        continue;
      }
      const payload: unknown = await response.json();
      const content = extractMessageContent(payload);
      if (content) return content;
      lastFailure = `AI provider returned an empty response for model ${model}.`;
    } catch (error) {
      lastFailure = error instanceof Error && error.name === "TimeoutError"
        ? `AI model ${model} timed out.`
        : `AI model ${model} could not be reached.`;
    }
  }
  // Every model that answered said "rate limited": pause and resume later instead of burning retry attempts.
  if (attempts > 0 && quotaHits === attempts) throw new ProviderQuotaError(quotaWait);
  throw new Error(lastFailure);
}

type MissionEventKind = "planned" | "step_started" | "tool_run" | "step_saved" | "steering_applied" | "decision_requested" | "quota_paused" | "verified" | "completed" | "failed" | "cancelled";

interface PendingDecisionPayload {
  question: string;
  options: Array<{ id: string; label: string; summary?: string }>;
  stepIndex: number;
  stepTitle: string;
  createdAt: string;
}

function parseDecisionCheckpoint(raw: string, stepIndex: number, stepTitle: string): { cleanText: string; decision: PendingDecisionPayload | null } {
  const match = raw.match(/<decision_checkpoint>([\s\S]*?)<\/decision_checkpoint>/i);
  if (!match) return { cleanText: raw, decision: null };
  const cleanText = raw.replace(match[0], "").trim();
  try {
    const parsed = JSON.parse(match[1].trim()) as { question?: unknown; options?: unknown };
    const question = typeof parsed.question === "string" ? parsed.question.trim().slice(0, 400) : "";
    const options = Array.isArray(parsed.options)
      ? parsed.options
          .map((opt, idx) => {
            if (!opt || typeof opt !== "object") return null;
            const rec = opt as Record<string, unknown>;
            const label = typeof rec.label === "string" ? rec.label.trim().slice(0, 120) : "";
            if (!label) return null;
            return {
              id: typeof rec.id === "string" && rec.id.trim() ? rec.id.trim().slice(0, 32) : `opt_${idx + 1}`,
              label,
              ...(typeof rec.summary === "string" && rec.summary.trim() ? { summary: rec.summary.trim().slice(0, 220) } : {}),
            };
          })
          .filter((item): item is { id: string; label: string; summary?: string } => Boolean(item))
          .slice(0, 4)
      : [];
    if (!question || options.length < 2) return { cleanText: cleanText || raw, decision: null };
    return {
      cleanText: cleanText || question,
      decision: { question, options, stepIndex, stepTitle, createdAt: new Date().toISOString() },
    };
  } catch {
    return { cleanText: cleanText || raw, decision: null };
  }
}

/** Best-effort timeline write: a missing table or a transient error must never break the mission itself. */
async function logEvent(job: { id: string; user_id: string }, kind: MissionEventKind, stepIndex: number | null, detail: Record<string, unknown> = {}) {
  try {
    await getSupabaseAdmin().from("mission_events").insert({ mission_id: job.id, user_id: job.user_id, step_index: stepIndex, kind, detail });
  } catch (error) {
    console.warn("[mission-worker:event]", error instanceof Error ? error.message : "unknown error");
  }
}

function parsePlan(raw: string): MissionStep[] {
  const stripped = raw.replace(/^\uFEFF/, "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const start = stripped.indexOf("[");
  const end = stripped.lastIndexOf("]");
  if (start < 0 || end <= start) throw new Error("The mission planner did not return a valid step plan.");
  const parsed: unknown = JSON.parse(stripped.slice(start, end + 1));
  if (!Array.isArray(parsed)) throw new Error("The mission plan must be a list of steps.");

  const steps: MissionStep[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const step = normalizeStep(item as Record<string, unknown>, steps.length);
    if (step) steps.push(step);
    if (steps.length >= MAX_PLAN_STEPS) break;
  }

  if (steps.length < 2) throw new Error("The mission planner returned too few valid steps.");
  if (!/verif|review|quality|check|validate|audit/i.test(steps[steps.length - 1].title)) {
    if (steps.length === MAX_PLAN_STEPS) steps.pop();
    steps.push(reviewStep(steps.length));
  }
  return steps;
}

function compileResult(results: StepResult[]): string {
  const joined = results.map((item, index) => `## ${index + 1}. ${item.title}\n\n${item.output}`).join("\n\n");
  return joined.length > 48_000 ? `${joined.slice(0, 47_500)}\n\n[Output shortened to fit the mission result limit.]` : joined;
}

type Admin = ReturnType<typeof getSupabaseAdmin>;

async function loadPendingSteering(admin: Admin, missionId: string): Promise<Array<{ id: number; message: string }>> {
  try {
    const { data } = await admin.from("mission_steering").select("id,message").eq("mission_id", missionId).is("applied_at", null).order("id", { ascending: true }).limit(5);
    return Array.isArray(data) ? data.map((row) => ({ id: Number(row.id), message: String(row.message).slice(0, 1500) })) : [];
  } catch {
    return [];
  }
}

async function markSteeringApplied(admin: Admin, ids: number[], step: number) {
  if (ids.length === 0) return;
  try {
    await admin.from("mission_steering").update({ applied_at: new Date().toISOString(), applied_step: step }).in("id", ids).is("applied_at", null);
  } catch (error) {
    console.warn("[mission-worker:steering]", error instanceof Error ? error.message : "unknown error");
  }
}

async function persistToolRuns(job: MissionJob, stepIndex: number, runs: Array<{ name: string; argsHash: string; status: string; failed: boolean; summary: string; durationMs: number }>) {
  if (runs.length === 0) return;
  try {
    await getSupabaseAdmin().from("mission_tool_runs").insert(runs.map((run) => ({
      mission_id: job.id, user_id: job.user_id, step_index: stepIndex, tool_name: run.name.slice(0, 80),
      args_hash: run.argsHash.slice(0, 64), status: run.status, failed: run.failed,
      summary: run.summary.slice(0, 400), duration_ms: Math.max(0, Math.round(run.durationMs)),
    })));
    await logEvent(job, "tool_run", stepIndex, { tools: runs.map((run) => ({ name: run.name, failed: run.failed })) });
  } catch (error) {
    console.warn("[mission-worker:tool-ledger]", error instanceof Error ? error.message : "unknown error");
  }
}

async function updateTask(admin: Admin, job: MissionJob, stepIndex: number, patch: Record<string, unknown>) {
  try {
    await admin.from("mission_tasks").update({ ...patch, updated_at: new Date().toISOString() }).eq("mission_id", job.id).eq("step_index", stepIndex);
  } catch (error) {
    console.warn("[mission-worker:task]", error instanceof Error ? error.message : "unknown error");
  }
}

/** Idempotent: the (mission, step) key means a duplicate or stale-worker write cannot create a second checkpoint. */
async function saveCheckpoint(admin: Admin, job: MissionJob, stepIndex: number, output: string, toolEvidenced: boolean, acceptance: StepResult["acceptance"] | null) {
  try {
    await admin.from("mission_checkpoints").upsert({
      mission_id: job.id, user_id: job.user_id, step_index: stepIndex, output_chars: output.length,
      output_sha256: outputSha256(output), evidence_level: toolEvidenced ? "tool_evidenced" : "content_only",
      acceptance_met: acceptance === null || acceptance === "unreported" ? null : acceptance === "met",
    }, { onConflict: "mission_id,step_index", ignoreDuplicates: true });
  } catch (error) {
    console.warn("[mission-worker:checkpoint]", error instanceof Error ? error.message : "unknown error");
  }
  try {
    const remainingSteps = Array.isArray(job.plan)
      ? job.plan.slice(stepIndex + 1).map((item) => item.title)
      : [];
    const completedSummary = `Completed mission step ${stepIndex + 1}: ${job.plan?.[stepIndex]?.title ?? "Step"}\n${output.slice(0, 2500)}`;
    const partialTail = output.slice(-1000);
    await saveExecutionCheckpoint({
      userId: job.user_id,
      ownerScope: `user:${job.user_id}`,
      checkpoint: {
        schemaVersion: 1,
        checkpointId: `mission_${job.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 36)}`,
        taskType: "mission",
        cycle: Math.min(MAX_CHECKPOINT_RESUME_CYCLES, stepIndex + 1),
        maxCycles: MAX_CHECKPOINT_RESUME_CYCLES,
        goalSummary: `${job.title}: ${job.prompt.slice(0, 600)}`,
        completedWork: completedSummary,
        pendingSteps: remainingSteps,
        partialOutputTail: partialTail,
        progressHash: computeProgressHash(completedSummary, partialTail, remainingSteps),
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      },
    });
  } catch (error) {
    console.warn("[mission-worker:github-checkpoint]", error instanceof Error ? error.message : "unknown error");
  }
}

async function processClaimedJob(job: MissionJob, startedAt: number, originUrl?: string) {
  const admin = getSupabaseAdmin();

  if (!Array.isArray(job.plan) || job.plan.length === 0) {
    const rawPlan = await callModel(
      "You are KYVORIX Mission Planner. Convert the user's request into a safe, practical, self-contained work plan. During execution each step may use read-only tools (the user\'s connected GitHub repositories, web search and page reading, public docs) when they are available; there is no shell, no test runner, no deployment and no write access. Plan research and reading steps only when they help, and never plan steps that run code, run tests, deploy or modify anything. The plan must include a final quality review step. Return only a JSON array of 3 to 5 objects, each with string keys title, instruction and acceptance (one sentence: how to tell the step is done), and an optional dependsOn array of 0-based indexes of EARLIER steps it builds on. Keep instructions concise and make each step produce a useful deliverable.",
      `Mission title: ${job.title}\n\nUser request:\n${job.prompt}\n\nReturn only the JSON array.`,
      1000,
      startedAt
    );
    const plan = parsePlan(rawPlan);
    const { data, error } = await admin
      .from("mission_jobs")
      .update({
        plan,
        current_step: 0,
        status: "queued",
        attempt_count: 0,
        last_error: null,
        lease_token: null,
        lease_expires_at: null,
        next_run_at: new Date().toISOString(),
        last_heartbeat_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", job.id)
      .eq("lease_token", job.lease_token)
      .eq("status", "running")
      .eq("cancel_requested", false)
      .select("id")
      .maybeSingle();

    if (error) throw new Error("Could not save the mission plan.");
    if (!data) {
      await admin.from("mission_jobs").update({
        status: "cancelled",
        lease_token: null,
        lease_expires_at: null,
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("id", job.id).eq("lease_token", job.lease_token).eq("cancel_requested", true);
      return { processed: true, outcome: "cancelled" };
    }
    await logEvent(job, "planned", null, { steps: plan.map((item) => item.title) });
    try {
      await admin.from("mission_tasks").upsert(taskRows({ missionId: job.id, userId: job.user_id, plan }), { onConflict: "mission_id,step_index" });
    } catch (error) {
      console.warn("[mission-worker:tasks]", error instanceof Error ? error.message : "unknown error");
    }
    return { processed: true, outcome: "planned", stepCount: plan.length };
  }

  if (job.current_step >= job.plan.length) {
    const results = Array.isArray(job.step_results) ? job.step_results : [];
    const result = compileResult(results);
    const verification = verifyMission(job.plan.map((item) => item.title), results, result);
    const { error } = await admin.from("mission_jobs").update({
      status: "completed",
      result,
      verification,
      completed_at: new Date().toISOString(),
      lease_token: null,
      lease_expires_at: null,
      updated_at: new Date().toISOString(),
    }).eq("id", job.id).eq("lease_token", job.lease_token).eq("status", "running");
    if (error) throw new Error("Could not finalize the mission.");
    await logEvent(job, "completed", null, { evidenceLevel: verification.evidenceLevel, status: verification.status });
    return { processed: true, outcome: "completed" };
  }

  const step = job.plan[job.current_step];
  if (!step || typeof step.instruction !== "string") throw new Error("The stored mission plan is invalid.");
  const priorResults = buildStepContext(job.plan, Array.isArray(job.step_results) ? job.step_results : [], job.current_step);

  // Steering: instructions the user added while the mission runs are applied here, at a safe step boundary.
  const steering = await loadPendingSteering(admin, job.id);
  const steeringText = steering.length > 0
    ? `\n\nUser steering received during this mission (follow it for this and later steps, it overrides conflicting plan details):\n${steering.map((item) => `- ${item.message}`).join("\n")}`
    : "";

  const playbookCtx = await loadRelevantPlaybooksContext({ userId: job.user_id, query: `${job.title} ${step.title} ${step.instruction}` }).catch(() => ({ block: "", matchedIds: [] }));
  const system = "You are KYVORIX Mission Agent, completing one bounded step in a durable background task. You may call the read-only tools provided (connected GitHub repositories, web search and page reading) when the step genuinely needs facts you do not have; prefer at most two or three tool calls and then write the deliverable. You have NO shell, test runner, deployment or write access: never claim to have run code or tests, changed files, or deployed anything. State what came from a tool result and what is an assumption, and name the source (repository path or URL) for tool-derived facts. If a tool fails or returns nothing, say so instead of guessing. Produce a self-contained step deliverable. If this is a verification or final review step, read ALL prior step deliverables and Verified tool runs completely, report the exact final status (pass/fail/incomplete) with verified evidence or error causes, and finish with clear, concrete next steps for the user. If any tool result reports setupRequired: true, explain clearly where the setting is, how to reach it, and the exact setup steps in the user's language. If a critical strategic ambiguity blocks the next step and cannot be inferred safely, append <decision_checkpoint>{\"question\":\"...\",\"options\":[{\"id\":\"a\",\"label\":\"...\"},{\"id\":\"b\",\"label\":\"...\"}]}</decision_checkpoint> with 2-4 options." + playbookCtx.block;
  const prompt = `Mission: ${job.title}\n\nOriginal request:\n${job.prompt}\n\nFull plan:\n${job.plan.map((item, index) => `${index + 1}. ${item.title}: ${item.instruction}`).join("\n")}\n\nCompleted step results:\n${priorResults || "(This is the first execution step.)"}\n\nCurrent step (${job.current_step + 1} of ${job.plan.length}): ${step.title}\nInstruction: ${step.instruction}${step.acceptance ? `\nAcceptance criteria: ${step.acceptance}` : ""}${steeringText}\n\nReturn the deliverable for this step only; do not repeat the full previous output. ${step.acceptance ? "Finish with one last line exactly in the form `ACCEPTANCE: met`, `ACCEPTANCE: partially met` or `ACCEPTANCE: not met` (then a short reason), judged honestly against the acceptance criteria." : ""}`;
  await logEvent(job, "step_started", job.current_step, { title: step.title, steering: steering.length });
  await updateTask(admin, job, job.current_step, { status: "running", started_at: new Date().toISOString() });
  const span = startSpan("mission.step", { mission: job.id, step: job.current_step + 1, attempt: job.attempt_count });

  let output = "";
  let toolRuns: StoredToolRun[] = [];
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("The server-side AI provider is not configured.");

  const isClosingReviewStep = job.current_step >= job.plan.length - 1;
  // Whether this step is large enough for parallel workers is the model router's decision, not a word match.
  const parallelEligible = !isClosingReviewStep && Boolean(originUrl) && remainingBudgetMs(startedAt) >= 24_000;
  const shouldParallelizeStep = parallelEligible
    && (await decideIntent({ text: step.instruction + "\n" + job.prompt, mode: "mission" })).parallel;

  if (shouldParallelizeStep && originUrl) {
    try {
      await logEvent(job, "tool_run", job.current_step, {
        status: "Sub-agent is running",
        currentTask: step.title,
        parallel: true,
      });
      const parallelBudgetMs = Math.min(26_000, remainingBudgetMs(startedAt) - 6_000);
      const parallelOut = await runParallelSubAgents({
        originUrl,
        prompt: step.instruction + "\n\nOverall mission context:\n" + job.prompt.slice(0, 1200),
        mode: "mission",
        modelId: "spadec-3.5",
        userId: job.user_id,
        sessionId: "mission:" + job.id,
        githubEnabled: true,
        sharedContext: priorResults || undefined,
        languageHint: "en",
        totalTokenBudget: 6_000,
        requestedWorkers: 3,
        workerTimeoutMs: Math.min(21_000, parallelBudgetMs),
        softDeadlineAt: Date.now() + parallelBudgetMs,
      });

      const quotaErr = parallelOut.results
        .map((r) => r.error || "")
        .find((err) => err.startsWith("QUOTA_EXHAUSTED:"));
      if (quotaErr && parallelOut.succeededCount === 0) {
        const seconds = Number(quotaErr.split(":")[1]) || 120;
        throw new ProviderQuotaError(seconds);
      }

      const aggregatedRuns = parallelOut.results.flatMap((r) =>
        r.toolRuns.map((run) => ({
          name: run.name,
          argsHash: outputSha256(r.subAgentId + ":" + run.name),
          status: run.status,
          failed: run.failed,
          summary: ("[" + r.title + "] " + run.summary).slice(0, 1800),
          durationMs: r.durationMs,
        })),
      );
      if (aggregatedRuns.length > 0) {
        toolRuns = aggregatedRuns.map((run) => ({
          name: run.name,
          failed: run.failed,
          status: run.status,
          summary: run.summary,
        }));
        await persistToolRuns(job, job.current_step, aggregatedRuns);
      }

      if (parallelOut.succeededCount > 0) {
        if (remainingBudgetMs(startedAt) >= 8_000) {
          output = await callModel(
            system,
            prompt + "\n\n" + parallelOut.contextBlock,
            1800,
            startedAt,
          );
        } else {
          output = parallelOut.results
            .filter((r) => r.ok && r.output.trim().length > 0)
            .map((r) => "### " + r.title + "\n" + r.output)
            .join("\n\n");
        }
      }
    } catch (error) {
      if (error instanceof ProviderQuotaError) throw error;
      console.warn("[mission-worker:parallel-subagents]", error instanceof Error ? error.message : "unknown error");
    }
  }

  if (output.trim().length < 40) {
    try {
      const budget = Math.min(MISSION_TOOL_STEP_BUDGET_MS, remainingBudgetMs(startedAt));
      const toolStep = await runMissionToolStep({
        apiKey, modelId: MODEL_CANDIDATES[0], system, prompt, userId: job.user_id, maxSteps: 4, totalMs: budget,
      });
      output = toolStep.text;
      toolRuns = toolStep.runs.map((run) => ({ name: run.name, failed: run.failed, status: run.status, summary: run.summary.slice(0, 1800) }));
      await persistToolRuns(job, job.current_step, toolStep.runs);
    } catch (error) {
      if (error instanceof ProviderQuotaError) throw error;
      console.warn("[mission-worker:tool-step]", error instanceof Error ? error.message : "unknown error");
    }
  }
  if (output.trim().length < 40) {
    // The tool-using attempt produced nothing usable (timeout, model without tool support): fall back to a plain
    // model call inside the remaining budget. The step is then honestly recorded with zero tool runs.
    toolRuns = [];
    output = await callModel(system, prompt, 1800, startedAt);
  }

  if (output.trim().length < 40) throw new Error("The AI response was too short to save as a useful step result.");
  const previous = Array.isArray(job.step_results) ? job.step_results : [];
  const accepted = parseAcceptance(output);
  if (accepted.text.length >= 40) output = accepted.text;
  const isFinal = job.current_step + 1 >= job.plan.length;
  const parsedCheckpoint = !isFinal && steering.length === 0
    ? parseDecisionCheckpoint(output, job.current_step, step.title)
    : { cleanText: output, decision: null };
  output = parsedCheckpoint.cleanText || output;
  const pendingDecision = parsedCheckpoint.decision;
  const stepRecovered = job.attempt_count > 1 || Boolean(job.last_error) || toolRuns.some((run) => run.failed);
  const nextResults: StepResult[] = [...previous, {
    title: step.title,
    output: output.slice(0, MAX_OUTPUT_CHARS),
    completedAt: new Date().toISOString(),
    evidence: stepEvidence(previous.length + 1, { title: step.title, output, toolRuns }),
    toolRuns,
    acceptance: step.acceptance ? accepted.verdict : undefined,
    ...(stepRecovered ? { recovered: true } : {}),
  }];
  const finalResult = isFinal ? compileResult(nextResults) : null;
  const verification = verifyMission(job.plan.map((item) => item.title), nextResults, finalResult);

  const { data, error } = await admin
    .from("mission_jobs")
    .update({
      step_results: nextResults,
      current_step: job.current_step + 1,
      status: isFinal ? "completed" : pendingDecision ? "awaiting_decision" : "queued",
      ...(pendingDecision ? { pending_decision: pendingDecision } : { pending_decision: null }),
      result: finalResult,
      verification: isFinal ? verification : {},
      attempt_count: 0,
      last_error: null,
      lease_token: null,
      lease_expires_at: null,
      next_run_at: new Date().toISOString(),
      last_heartbeat_at: new Date().toISOString(),
      completed_at: isFinal ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", job.id)
    .eq("lease_token", job.lease_token)
    .eq("current_step", job.current_step)
    .eq("status", "running")
    .eq("cancel_requested", false)
    .select("id,status")
    .maybeSingle();

  if (error) throw new Error("Could not save the mission step.");
  if (!data) {
    await admin.from("mission_jobs").update({
      status: "cancelled",
      lease_token: null,
      lease_expires_at: null,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", job.id).eq("lease_token", job.lease_token).eq("cancel_requested", true);
    return { processed: true, outcome: "cancelled" };
  }
  span.end({ outcome: "saved", toolCalls: toolRuns.length, toolFailures: toolRuns.filter((run) => run.failed).length, chars: output.length, evidenceLevel: toolRuns.some((run) => !run.failed) ? "tool_evidenced" : "content_only" });
  await updateTask(admin, job, job.current_step, { status: "done", finished_at: new Date().toISOString(), tool_calls: toolRuns.length, tool_failures: toolRuns.filter((run) => run.failed).length });
  await saveCheckpoint(admin, job, job.current_step, output, toolRuns.some((run) => !run.failed), step.acceptance ? accepted.verdict : null);
  await markSteeringApplied(admin, steering.map((item) => item.id), job.current_step);
  if (steering.length > 0) await logEvent(job, "steering_applied", job.current_step, { count: steering.length });
  await logEvent(job, "step_saved", job.current_step, { title: step.title, chars: output.length, toolCalls: toolRuns.length, toolFailures: toolRuns.filter((run) => run.failed).length });
  if (pendingDecision) {
    await logEvent(job, "decision_requested", job.current_step, { question: pendingDecision.question, options: pendingDecision.options.length });
    return { processed: true, outcome: "awaiting_decision", step: job.current_step + 1 };
  }
  if (isFinal) {
    await logEvent(job, "completed", null, { evidenceLevel: verification.evidenceLevel, status: verification.status });
    const hadRecovery = nextResults.some((item) => item.recovered || (item.toolRuns ?? []).some((run) => run.failed));
    if (hadRecovery && finalResult) {
      await distillAndStorePlaybook({
        userId: job.user_id,
        sourceKind: "mission",
        problemText: `${job.title}\n${job.prompt.slice(0, 1200)}`,
        resolutionText: finalResult.slice(0, 2200),
      }).catch(() => null);
    }
  }
  return { processed: true, outcome: isFinal ? "completed" : "step_saved", step: job.current_step + 1 };
}

async function handleWorker(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  const authorization = req.headers.get("authorization") ?? "";
  const suppliedBearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  const timestamp = req.headers.get("x-mission-timestamp") ?? "";
  const suppliedSignature = req.headers.get("x-mission-signature") ?? "";
  const suppliedWorkerSignature = req.headers.get("x-mission-worker-signature") ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  const parsedTimestamp = /^\d{10}$/.test(timestamp) ? Number(timestamp) : 0;
  const timestampFresh = parsedTimestamp > 0 && Math.abs(Math.floor(Date.now() / 1000) - parsedTimestamp) <= 120;
  const expectedSignature = expected && timestampFresh
    ? createHmac("sha256", expected).update(`${timestamp}.{}`).digest("hex")
    : "";
  const validBearer = Boolean(expected && suppliedBearer && safeEqual(suppliedBearer, expected));
  const validSignature = Boolean(expectedSignature && suppliedSignature && safeEqual(suppliedSignature, expectedSignature));
  const validWorkerSignature = timestampFresh && verifyMissionWorkerSignature(timestamp, "{}", suppliedWorkerSignature, serviceRoleKey);

  if (!validBearer && !validSignature && !validWorkerSignature) {
    return jsonError("Unauthorized worker request.", 401);
  }

  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin.rpc("claim_mission_job", { p_lease_seconds: MISSION_LEASE_SECONDS });
    if (error) {
      console.error("[mission-worker:claim]", error.message);
      return jsonError("The durable mission queue is not ready.", 503);
    }

    const job = (Array.isArray(data) ? data[0] : data) as MissionJob | null;
    if (!job) return NextResponse.json({ ok: true, claimed: false }, { headers: { "Cache-Control": "no-store" } });

    const startedAt = Date.now();
    try {
      const outcome = await processClaimedJob(job, startedAt, req.url);
      const currentStepCount = "step" in outcome && typeof outcome.step === "number" ? outcome.step : job.current_step;
      const shouldAutoChain =
        (outcome.outcome === "planned" || outcome.outcome === "step_saved") &&
        currentStepCount < MAX_CHECKPOINT_RESUME_CYCLES &&
        Boolean(serviceRoleKey);
      if (shouldAutoChain) {
        const nextWorkerUrl = new URL("/api/internal/mission-worker", req.url).toString();
        const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET ?? "";
        after(async () => {
          await new Promise((resolve) => setTimeout(resolve, CHECKPOINT_RESUME_COOLDOWN_MS));
          const nextTs = String(Math.floor(Date.now() / 1000)).padStart(10, "0");
          const nextWorkerSig = createMissionWorkerSignature(nextTs, "{}", serviceRoleKey);
          const nextDispatchSig = expected
            ? createHmac("sha256", expected).update(`${nextTs}.{}`).digest("hex")
            : "";
          try {
            await fetch(nextWorkerUrl, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(expected ? { Authorization: `Bearer ${expected}` } : {}),
                "x-mission-timestamp": nextTs,
                "x-mission-worker-signature": nextWorkerSig,
                ...(nextDispatchSig ? { "x-mission-signature": nextDispatchSig } : {}),
                ...(bypassSecret ? { "x-vercel-protection-bypass": bypassSecret } : {}),
              },
              body: "{}",
              signal: AbortSignal.timeout(10_000),
              cache: "no-store",
            });
          } catch (chainError) {
            console.warn("[mission-worker:auto-chain]", chainError instanceof Error ? chainError.message : "unknown error");
          }
        });
      }
      return NextResponse.json({ ok: true, claimed: true, jobId: job.id, ...outcome }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof ProviderQuotaError) {
        const { data: paused, error: pauseError } = await admin.rpc("pause_mission_for_quota", {
          p_job_id: job.id, p_lease_token: job.lease_token, p_retry_seconds: error.retryAfterSeconds,
        });
        if (pauseError) console.error("[mission-worker:quota-pause]", pauseError.message);
        if (paused) await logEvent(job, "quota_paused", job.current_step, { retryAfterSeconds: error.retryAfterSeconds });
        return NextResponse.json({ ok: true, claimed: true, jobId: job.id, outcome: paused ? "waiting_for_quota" : "lease_lost" }, { headers: { "Cache-Control": "no-store" } });
      }
      const message = error instanceof Error ? error.message : "Mission step failed unexpectedly.";
      const { data: recorded, error: recordError } = await admin.rpc("record_mission_failure", {
        p_job_id: job.id,
        p_lease_token: job.lease_token,
        p_error: message.slice(0, 1500),
      });
      if (recordError) console.error("[mission-worker:failure-record]", recordError.message);
      console.error("[mission-worker:step]", { jobId: job.id, message });
      return NextResponse.json({
        ok: false,
        claimed: true,
        jobId: job.id,
        outcome: recorded ? "retry_scheduled_or_failed" : "lease_lost",
      }, { status: 200, headers: { "Cache-Control": "no-store" } });
    }
  } catch (error) {
    console.error("[mission-worker]", error instanceof Error ? error.message : "unknown error");
    return jsonError("Mission worker is temporarily unavailable.", 503);
  }
}

export async function GET(req: NextRequest) {
  return handleWorker(req);
}

export async function POST(req: NextRequest) {
  return handleWorker(req);
}
