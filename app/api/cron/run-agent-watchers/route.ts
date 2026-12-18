import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { buildWatcherPrompt, spawnWatcherMission, type WatcherType } from "@/lib/agentWatchers.server";

export const runtime = "nodejs";
export const maxDuration = 55;

function authorizedCron(req: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  const supplied = auth.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  if (!cronSecret || !supplied) return false;
  const a = Buffer.from(cronSecret);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(req: NextRequest) {
  if (!authorizedCron(req)) {
    return NextResponse.json({ error: "Unauthorized cron request." }, { status: 401 });
  }

  const admin = getSupabaseAdmin();
  const { data: watchers, error } = await admin
    .from("agent_watchers")
    .select("id,user_id,repo_full_name,watcher_type,branch_filter,last_triggered_at")
    .in("watcher_type", ["scheduled_repo_audit", "vercel_deploy_watch"])
    .eq("enabled", true)
    .limit(25);

  if (error || !watchers?.length) {
    return NextResponse.json({ ok: true, triggered: 0 }, { headers: { "Cache-Control": "no-store" } });
  }

  const now = Date.now();
  const todayKey = new Date().toISOString().slice(0, 10);
  let triggered = 0;

  for (const w of watchers) {
    const lastMs = w.last_triggered_at ? Date.parse(w.last_triggered_at) : 0;
    const minCooldownMs = w.watcher_type === "vercel_deploy_watch" ? 60 * 60 * 1000 : 20 * 60 * 60 * 1000;
    if (lastMs && now - lastMs < minCooldownMs) continue;

    const { title, prompt } = buildWatcherPrompt({
      watcherType: w.watcher_type as WatcherType,
      repoFullName: w.repo_full_name,
      refName: w.branch_filter ?? "main",
      contextDetail: `Scheduled cron run on ${todayKey}.`,
    });

    const res = await spawnWatcherMission({
      watcherId: w.id,
      userId: w.user_id,
      repoFullName: w.repo_full_name,
      eventType: "scheduled_cron",
      refName: w.branch_filter ?? "main",
      title,
      prompt,
      idempotencyKey: `cron_${w.id}_${todayKey}`,
      originUrl: req.url,
    });
    if (res.missionId) triggered += 1;
  }

  return NextResponse.json({ ok: true, checked: watchers.length, triggered }, { headers: { "Cache-Control": "no-store" } });
}
