import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { buildWatcherPrompt, spawnWatcherMission, verifyUserRepositoryAccess, type WatcherType } from "@/lib/agentWatchers.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_TYPES = new Set<WatcherType>([
  "ci_failure_autofix",
  "pr_auto_review",
  "vercel_deploy_watch",
  "scheduled_repo_audit",
]);

export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  const admin = getSupabaseAdmin();
  const [watchersRes, eventsRes, connRes] = await Promise.all([
    admin
      .from("agent_watchers")
      .select("id,repo_full_name,watcher_type,branch_filter,enabled,last_triggered_at,last_status,last_summary,last_mission_id,created_at,updated_at")
      .eq("user_id", auth.user.id)
      .order("updated_at", { ascending: false })
      .limit(30),
    admin
      .from("watcher_events")
      .select("id,watcher_id,repo_full_name,event_type,ref_name,status,summary,mission_id,created_at")
      .eq("user_id", auth.user.id)
      .order("created_at", { ascending: false })
      .limit(30),
    admin
      .from("github_connections")
      .select("installation_id,selected_repo")
      .eq("user_id", auth.user.id)
      .maybeSingle(),
  ]);

  return NextResponse.json(
    {
      watchers: watchersRes.error ? [] : (watchersRes.data ?? []),
      events: eventsRes.error ? [] : (eventsRes.data ?? []),
      githubAppInstalled: Boolean(connRes.data?.installation_id),
      selectedRepo: typeof connRes.data?.selected_repo === "string" ? connRes.data.selected_repo : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  let body: Record<string, unknown> | null = null;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid watcher payload." }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const action = typeof body?.action === "string" ? body.action : "upsert";

  if (action === "toggle") {
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) return NextResponse.json({ error: "Watcher ID is required." }, { status: 400 });
    const nextEnabled = Boolean(body?.enabled);
    if (nextEnabled) {
      const { data: existing } = await admin
        .from("agent_watchers")
        .select("repo_full_name")
        .eq("id", id)
        .eq("user_id", auth.user.id)
        .maybeSingle();
      if (!existing) return NextResponse.json({ error: "Watcher not found." }, { status: 404 });
      const access = await verifyUserRepositoryAccess(auth.user.id, existing.repo_full_name);
      if (!access.ok) {
        return NextResponse.json({ error: access.error }, { status: access.status });
      }
    }
    const { data, error } = await admin
      .from("agent_watchers")
      .update({ enabled: nextEnabled, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", auth.user.id)
      .select("*")
      .maybeSingle();
    if (error || !data) return NextResponse.json({ error: "Watcher not found." }, { status: 404 });
    return NextResponse.json({ watcher: data }, { headers: { "Cache-Control": "no-store" } });
  }

  if (action === "trigger") {
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) return NextResponse.json({ error: "Watcher ID is required." }, { status: 400 });
    const { data: watcher } = await admin
      .from("agent_watchers")
      .select("id,repo_full_name,watcher_type,branch_filter")
      .eq("id", id)
      .eq("user_id", auth.user.id)
      .maybeSingle();
    if (!watcher) return NextResponse.json({ error: "Watcher not found." }, { status: 404 });

    const { title, prompt } = buildWatcherPrompt({
      watcherType: watcher.watcher_type as WatcherType,
      repoFullName: watcher.repo_full_name,
      refName: watcher.branch_filter ?? "main",
      contextDetail: "Manual proactive watcher run requested from Mission Center.",
    });

    const spawned = await spawnWatcherMission({
      watcherId: watcher.id,
      userId: auth.user.id,
      repoFullName: watcher.repo_full_name,
      eventType: "manual_trigger",
      refName: watcher.branch_filter,
      title,
      prompt,
      idempotencyKey: `watcher_${watcher.id}_${Date.now()}`,
      originUrl: req.url,
    });

    if (!spawned.missionId) {
      return NextResponse.json({ error: spawned.error || "Could not start watcher mission." }, { status: 409 });
    }
    return NextResponse.json({ ok: true, missionId: spawned.missionId }, { headers: { "Cache-Control": "no-store" } });
  }

  const watcherType = typeof body?.watcherType === "string" && ALLOWED_TYPES.has(body.watcherType as WatcherType)
    ? (body.watcherType as WatcherType)
    : null;
  let repoFullName = typeof body?.repoFullName === "string" ? body.repoFullName.trim() : "";
  if (!repoFullName) {
    const { data: conn } = await admin
      .from("github_connections")
      .select("selected_repo")
      .eq("user_id", auth.user.id)
      .maybeSingle();
    repoFullName = typeof conn?.selected_repo === "string" ? conn.selected_repo.trim() : "";
  }
  const branchFilter = typeof body?.branchFilter === "string" && body.branchFilter.trim()
    ? body.branchFilter.trim().slice(0, 80)
    : "main";

  if (!watcherType || !repoFullName || !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repoFullName)) {
    return NextResponse.json({ error: "Valid watcherType and owner/repo repository are required." }, { status: 400 });
  }

  const access = await verifyUserRepositoryAccess(auth.user.id, repoFullName);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const { data: saved, error } = await admin
    .from("agent_watchers")
    .upsert(
      {
        user_id: auth.user.id,
        repo_full_name: access.canonicalRepo,
        watcher_type: watcherType,
        branch_filter: branchFilter,
        enabled: body?.enabled !== false,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,repo_full_name,watcher_type" },
    )
    .select("*")
    .single();

  if (error || !saved) return NextResponse.json({ error: "Could not save watcher." }, { status: 500 });
  return NextResponse.json({ watcher: saved }, { status: 201, headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  const id = req.nextUrl.searchParams.get("id")?.trim() ?? "";
  if (!id) return NextResponse.json({ error: "Watcher ID is required." }, { status: 400 });

  await getSupabaseAdmin().from("agent_watchers").delete().eq("id", id).eq("user_id", auth.user.id);
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
