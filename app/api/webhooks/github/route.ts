import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import {
  buildWatcherPrompt,
  spawnWatcherMission,
  verifyGithubWebhookSignature,
  type WatcherType,
} from "@/lib/agentWatchers.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get("x-hub-signature-256");
  const secret = process.env.GITHUB_WEBHOOK_SECRET;

  if (!verifyGithubWebhookSignature(rawBody, signature, secret)) {
    return NextResponse.json({ error: "Invalid GitHub webhook signature." }, { status: 401 });
  }

  let payload: Record<string, any> | null = null;
  try {
    payload = JSON.parse(rawBody) as Record<string, any>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const event = req.headers.get("x-github-event") ?? "";
  const deliveryId = req.headers.get("x-github-delivery") ?? `${Date.now()}`;
  const repoFullName = typeof payload?.repository?.full_name === "string" ? payload.repository.full_name : "";
  if (!repoFullName) {
    return NextResponse.json({ ok: true, ignored: "No repository in event." });
  }

  let watcherType: WatcherType | null = null;
  let refName = "";
  let contextDetail = "";

  if (event === "workflow_run") {
    const run = payload?.workflow_run;
    if (payload?.action === "completed" && (run?.conclusion === "failure" || run?.conclusion === "timed_out")) {
      watcherType = "ci_failure_autofix";
      refName = String(run?.head_branch ?? "main");
      contextDetail = `Workflow "${run?.name ?? "CI"}" (${run?.conclusion}) on ${refName}: ${run?.html_url ?? ""}`;
    }
  } else if (event === "check_run") {
    const check = payload?.check_run;
    if (payload?.action === "completed" && (check?.conclusion === "failure" || check?.conclusion === "timed_out")) {
      watcherType = "ci_failure_autofix";
      refName = String(check?.check_suite?.head_branch ?? "main");
      contextDetail = `Check "${check?.name ?? "check"}" (${check?.conclusion}) on ${refName}: ${check?.html_url ?? ""}`;
    }
  } else if (event === "pull_request") {
    const pr = payload?.pull_request;
    if (["opened", "synchronize", "reopened"].includes(String(payload?.action))) {
      watcherType = "pr_auto_review";
      refName = String(pr?.head?.ref ?? "");
      contextDetail = `PR #${pr?.number ?? "?"}: ${pr?.title ?? ""}\nAuthor: ${pr?.user?.login ?? "unknown"}\nBase: ${pr?.base?.ref ?? "main"} <- Head: ${refName}\nURL: ${pr?.html_url ?? ""}`;
    }
  }

  if (!watcherType) {
    return NextResponse.json({ ok: true, ignored: `Event ${event} did not match a watcher trigger.` });
  }

  const admin = getSupabaseAdmin();
  const { data: watchers, error } = await admin
    .from("agent_watchers")
    .select("id,user_id,repo_full_name,watcher_type,branch_filter")
    .eq("repo_full_name", repoFullName)
    .eq("watcher_type", watcherType)
    .eq("enabled", true)
    .limit(10);

  if (error || !watchers?.length) {
    return NextResponse.json({ ok: true, matched: 0 });
  }

  const spawnedIds: string[] = [];
  for (const w of watchers) {
    if (w.branch_filter && refName && w.branch_filter !== refName) continue;
    const { title, prompt } = buildWatcherPrompt({
      watcherType,
      repoFullName,
      refName,
      contextDetail,
    });
    const out = await spawnWatcherMission({
      watcherId: w.id,
      userId: w.user_id,
      repoFullName,
      eventType: event,
      refName: refName || null,
      title,
      prompt,
      idempotencyKey: `gh_${w.id}_${deliveryId}`,
      originUrl: req.url,
    });
    if (out.missionId) spawnedIds.push(out.missionId);
  }

  return NextResponse.json({ ok: true, matched: watchers.length, spawnedMissionIds: spawnedIds });
}
