import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { createMissionWorkerSignature } from "@/lib/missionWorkerAuth";

export type WatcherType =
  | "ci_failure_autofix"
  | "pr_auto_review"
  | "vercel_deploy_watch"
  | "scheduled_repo_audit";

export interface AgentWatcherRecord {
  id: string;
  userId: string;
  repoFullName: string;
  watcherType: WatcherType;
  enabled: boolean;
  branchFilter: string;
  lastTriggeredAt?: string | null;
  lastStatus?: string | null;
  lastSummary?: string | null;
  lastMissionId?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface WatcherEventRecord {
  id: number;
  watcherId: string;
  repoFullName: string;
  eventType: string;
  refName?: string | null;
  status: string;
  summary: string;
  missionId?: string | null;
  createdAt: string;
}

export function verifyGithubWebhookSignature(rawBody: string, signatureHeader: string | null, secret: string | undefined): boolean {
  if (!secret || !signatureHeader) return false;
  const match = signatureHeader.match(/^sha256=([a-f0-9]{64})$/i);
  if (!match) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const left = Buffer.from(match[1], "hex");
  const right = Buffer.from(expected, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function triggerMissionWorkerBestEffort(originUrl?: string) {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const appUrl = originUrl || process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "");
  if (!serviceRoleKey || !appUrl) return;
  try {
    const workerUrl = new URL("/api/internal/mission-worker", appUrl).toString();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sig = createMissionWorkerSignature(timestamp, "{}", serviceRoleKey);
    const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET ?? "";
    void fetch(workerUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-mission-timestamp": timestamp,
        "x-mission-worker-signature": sig,
        ...(bypassSecret ? { "x-vercel-protection-bypass": bypassSecret } : {}),
      },
      body: "{}",
      signal: AbortSignal.timeout(4_000),
      cache: "no-store",
    }).catch(() => {});
  } catch {
    // Cron / dispatcher will still pick up the queued mission.
  }
}

export async function spawnWatcherMission(input: {
  watcherId: string;
  userId: string;
  repoFullName: string;
  eventType: string;
  refName?: string | null;
  title: string;
  prompt: string;
  idempotencyKey: string;
  originUrl?: string;
}): Promise<{ missionId: string | null; error?: string }> {
  const admin = getSupabaseAdmin();
  const { count: activeCount } = await admin
    .from("mission_jobs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", input.userId)
    .in("status", ["queued", "running", "retry_wait", "awaiting_decision"]);

  if ((activeCount ?? 0) >= 3) {
    await admin.from("watcher_events").insert({
      watcher_id: input.watcherId,
      user_id: input.userId,
      repo_full_name: input.repoFullName,
      event_type: input.eventType,
      ref_name: input.refName ?? null,
      status: "ignored",
      summary: "Skipped spawning mission: user already has 3 active missions.",
    });
    return { missionId: null, error: "Active mission cap reached." };
  }

  const { data: mission, error } = await admin
    .from("mission_jobs")
    .insert({
      user_id: input.userId,
      idempotency_key: input.idempotencyKey.slice(0, 120),
      title: input.title.slice(0, 120),
      prompt: input.prompt.slice(0, 12_000),
      status: "queued",
    })
    .select("id")
    .single();

  if (error || !mission) {
    return { missionId: null, error: error?.message ?? "Failed to queue watcher mission." };
  }

  const now = new Date().toISOString();
  await admin
    .from("agent_watchers")
    .update({
      last_triggered_at: now,
      last_status: "queued_mission",
      last_summary: input.title.slice(0, 240),
      last_mission_id: mission.id,
      updated_at: now,
    })
    .eq("id", input.watcherId)
    .eq("user_id", input.userId);

  await admin.from("watcher_events").insert({
    watcher_id: input.watcherId,
    user_id: input.userId,
    repo_full_name: input.repoFullName,
    event_type: input.eventType,
    ref_name: input.refName ?? null,
    status: "queued_mission",
    summary: input.title.slice(0, 500),
    mission_id: mission.id,
  });

  await triggerMissionWorkerBestEffort(input.originUrl);
  return { missionId: mission.id };
}

export function buildWatcherPrompt(input: {
  watcherType: WatcherType;
  repoFullName: string;
  refName?: string;
  contextDetail?: string;
}): { title: string; prompt: string } {
  const repo = input.repoFullName;
  const ref = input.refName || "main";
  switch (input.watcherType) {
    case "ci_failure_autofix":
      return {
        title: `CI Auto-Diagnose: ${repo} (${ref})`,
        prompt: [
          `Proactively investigate the failing CI / GitHub Actions workflow in ${repo} on branch/ref ${ref}.`,
          input.contextDetail ? `Event details:\n${input.contextDetail}` : "",
          "Inspect the failing workflow/files via read-only GitHub tools, consult any Repo Playbooks, identify the exact root cause, and prepare a step-by-step fix patch + verification checklist (never push without explicit user approval).",
        ].filter(Boolean).join("\n\n"),
      };
    case "pr_auto_review":
      return {
        title: `Auto PR Review: ${repo} (${ref})`,
        prompt: [
          `Perform a comprehensive parallel review of the pull request in ${repo} (${ref}).`,
          input.contextDetail ? `Pull request details:\n${input.contextDetail}` : "",
          "Check correctness, security/auth/RLS regressions, token/budget edge cases, TypeScript types, and missing tests using read-only GitHub tools.",
        ].filter(Boolean).join("\n\n"),
      };
    case "vercel_deploy_watch":
      return {
        title: `Vercel Deploy Watch: ${repo}`,
        prompt: [
          `Check recent Vercel deployment health for ${repo}.`,
          input.contextDetail ? `Deployment details:\n${input.contextDetail}` : "",
          "If a recent deployment failed, trace the offending commit/build step and prepare a concise remediation plan.",
        ].filter(Boolean).join("\n\n"),
      };
    case "scheduled_repo_audit":
      return {
        title: `Scheduled Repo Audit: ${repo} (${ref})`,
        prompt: [
          `Run a proactive repository health, security, and test-coverage audit on ${repo} (${ref}).`,
          "Identify stale risks, potential regressions, security gaps, and prioritized action items.",
        ].join("\n\n"),
      };
  }
}
