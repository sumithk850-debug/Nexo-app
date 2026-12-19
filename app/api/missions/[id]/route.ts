import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { triggerMissionWorkerBestEffort } from "@/lib/agentWatchers.server";

const LEGACY_MISSION_FIELDS =
  "id,title,prompt,status,plan,current_step,step_results,result,verification,attempt_count,last_error,cancel_requested,created_at,updated_at,started_at,completed_at";
const MISSION_FIELDS = `${LEGACY_MISSION_FIELDS},pending_decision`;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function getMissionId(context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ? id : null;
}

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const id = await getMissionId(context);
  if (!id) return jsonError("Mission not found.", 404);

  try {
    let { data, error } = await getSupabaseAdmin()
      .from("mission_jobs")
      .select(MISSION_FIELDS)
      .eq("id", id)
      .eq("user_id", auth.user.id)
      .maybeSingle();
    if (error?.code === "42703") {
      const fallback = await getSupabaseAdmin()
        .from("mission_jobs")
        .select(LEGACY_MISSION_FIELDS)
        .eq("id", id)
        .eq("user_id", auth.user.id)
        .maybeSingle();
      data = fallback.data as typeof data;
      error = fallback.error;
    }

    if (error) {
      console.error("[missions:read]", error.message);
      return jsonError("Mission details are temporarily unavailable.", 503);
    }
    if (!data) return jsonError("Mission not found.", 404);
    // Durable timeline + tool ledger (owner-scoped). Missing tables (migration 022 not applied yet) just yield empty lists.
    const admin = getSupabaseAdmin();
    const [events, toolRuns, steering] = await Promise.all([
      admin.from("mission_events").select("id,step_index,kind,detail,created_at").eq("mission_id", id).eq("user_id", auth.user.id).order("id", { ascending: false }).limit(60),
      admin.from("mission_tool_runs").select("id,step_index,tool_name,status,failed,summary,duration_ms,created_at").eq("mission_id", id).eq("user_id", auth.user.id).order("id", { ascending: false }).limit(60),
      admin.from("mission_steering").select("id,mode,message,applied_at,applied_step,created_at").eq("mission_id", id).eq("user_id", auth.user.id).order("id", { ascending: false }).limit(20),
    ]);
    return NextResponse.json({
      mission: data,
      events: events.error ? [] : (events.data ?? []).reverse(),
      toolRuns: toolRuns.error ? [] : (toolRuns.data ?? []).reverse(),
      steering: steering.error ? [] : (steering.data ?? []).reverse(),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[missions:read]", error instanceof Error ? error.message : "unknown error");
    return jsonError("Mission service is not configured yet.", 503);
  }
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const id = await getMissionId(context);
  if (!id) return jsonError("Mission not found.", 404);

  let body: { action?: unknown; message?: unknown; optionLabel?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid mission action.", 400);
  }
  if (body.action === "steer" || body.action === "follow_up") return queueSteering(auth.user.id, id, body.action, body.message);
  if (body.action === "decide") return resolveMissionDecision(auth.user.id, id, body.optionLabel ?? body.message, req.url);
  if (body.action === "resume_quota") return resumeQuotaPausedMission(auth.user.id, id, req.url);
  if (body.action !== "cancel") return jsonError("Unsupported mission action.", 400);

  try {
    const admin = getSupabaseAdmin();
    const { data: mission, error: readError } = await admin
      .from("mission_jobs")
      .select("id,status,cancel_requested")
      .eq("id", id)
      .eq("user_id", auth.user.id)
      .maybeSingle();

    if (readError) {
      console.error("[missions:cancel:read]", readError.message);
      return jsonError("Could not read this mission.", 503);
    }
    if (!mission) return jsonError("Mission not found.", 404);

    if (["completed", "failed", "cancelled"].includes(mission.status)) {
      return NextResponse.json({ status: mission.status }, { headers: { "Cache-Control": "no-store" } });
    }

    const queued = mission.status === "queued" || mission.status === "retry_wait" || mission.status === "waiting_for_quota" || mission.status === "awaiting_decision";
    const { data, error } = await admin
      .from("mission_jobs")
      .update({
        cancel_requested: true,
        status: queued ? "cancelled" : "running",
        completed_at: queued ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("user_id", auth.user.id)
      .in("status", ["queued", "running", "retry_wait", "waiting_for_quota", "awaiting_decision"])
      .select("id,status,cancel_requested")
      .maybeSingle();

    if (error) {
      console.error("[missions:cancel:update]", error.message);
      return jsonError("Could not cancel this mission right now.", 503);
    }
    if (!data) return jsonError("Mission state changed. Refresh and try again.", 409);

    return NextResponse.json({ status: data.status, cancelRequested: data.cancel_requested }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[missions:cancel]", error instanceof Error ? error.message : "unknown error");
    return jsonError("Mission service is not configured yet.", 503);
  }
}

const MAX_PENDING_STEERING = 5;

/** Adds a steering / follow-up instruction. It is applied by the worker at the next step boundary, never mid-call. */
async function queueSteering(userId: string, missionId: string, mode: "steer" | "follow_up", rawMessage: unknown) {
  const message = typeof rawMessage === "string" ? rawMessage.replace(/\u0000/g, "").trim() : "";
  if (message.length < 1 || message.length > 1500) return jsonError("Write between 1 and 1500 characters.", 400);
  try {
    const admin = getSupabaseAdmin();
    const { data: mission, error: readError } = await admin
      .from("mission_jobs").select("id,status,cancel_requested").eq("id", missionId).eq("user_id", userId).maybeSingle();
    if (readError) return jsonError("Could not read this mission.", 503);
    if (!mission) return jsonError("Mission not found.", 404);
    if (mission.cancel_requested || !["queued", "running", "retry_wait", "waiting_for_quota", "awaiting_decision"].includes(mission.status)) {
      return jsonError("This mission is no longer running, so it cannot be steered.", 409);
    }
    const { count, error: countError } = await admin
      .from("mission_steering").select("id", { count: "exact", head: true }).eq("mission_id", missionId).is("applied_at", null);
    if (countError) return jsonError("Steering is not available yet.", 503);
    if ((count ?? 0) >= MAX_PENDING_STEERING) return jsonError("Too many pending instructions. Wait for the next step to apply them.", 429);
    const { data, error } = await admin
      .from("mission_steering").insert({ mission_id: missionId, user_id: userId, mode, message }).select("id,mode,created_at").single();
    if (error) {
      console.error("[missions:steer]", error.message);
      return jsonError("Could not save this instruction.", 503);
    }
    return NextResponse.json({ steering: data, appliesAt: "next step boundary" }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[missions:steer]", error instanceof Error ? error.message : "unknown error");
    return jsonError("Mission service is not configured yet.", 503);
  }
}

async function resolveMissionDecision(userId: string, missionId: string, rawChoice: unknown, originUrl?: string) {
  const choice = typeof rawChoice === "string" ? rawChoice.replace(/\u0000/g, "").trim() : "";
  if (choice.length < 1 || choice.length > 1500) {
    return jsonError("Select an option or write a brief decision (1-1500 chars).", 400);
  }
  try {
    const admin = getSupabaseAdmin();
    const { data: mission, error: readErr } = await admin
      .from("mission_jobs")
      .select("id,status,cancel_requested")
      .eq("id", missionId)
      .eq("user_id", userId)
      .maybeSingle();
    if (readErr) return jsonError("Could not read this mission.", 503);
    if (!mission) return jsonError("Mission not found.", 404);
    if (mission.cancel_requested || mission.status !== "awaiting_decision") {
      return jsonError("This mission is not currently awaiting a checkpoint decision.", 409);
    }
    const decisionMessage = `Checkpoint decision selected: ${choice}`.slice(0, 1500);
    const { error: steerErr } = await admin.from("mission_steering").insert({
      mission_id: missionId,
      user_id: userId,
      mode: "steer",
      message: decisionMessage,
    });
    if (steerErr) {
      console.error("[missions:decide:steer]", steerErr.message);
      return jsonError("Could not save your checkpoint decision.", 503);
    }
    const { data: resumed, error: updErr } = await admin
      .from("mission_jobs")
      .update({
        status: "queued",
        pending_decision: null,
        next_run_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", missionId)
      .eq("user_id", userId)
      .eq("status", "awaiting_decision")
      .select("id,status")
      .maybeSingle();
    if (updErr || !resumed) return jsonError("Could not resume mission after decision.", 409);
    await triggerMissionWorkerBestEffort(originUrl);
    return NextResponse.json({ ok: true, status: resumed.status }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[missions:decide]", error instanceof Error ? error.message : "unknown error");
    return jsonError("Mission decision service is unavailable.", 503);
  }
}

async function resumeQuotaPausedMission(userId: string, missionId: string, originUrl?: string) {
  try {
    const admin = getSupabaseAdmin();
    const { data: resumed, error } = await admin
      .from("mission_jobs")
      .update({
        status: "queued",
        next_run_at: new Date().toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", missionId)
      .eq("user_id", userId)
      .eq("status", "waiting_for_quota")
      .eq("cancel_requested", false)
      .select("id,status")
      .maybeSingle();
    if (error) return jsonError("Could not resume this mission right now.", 503);
    if (!resumed) return jsonError("This mission is not waiting for quota recovery.", 409);
    await triggerMissionWorkerBestEffort(originUrl);
    return NextResponse.json({ ok: true, status: resumed.status }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[missions:resume-quota]", error instanceof Error ? error.message : "unknown error");
    return jsonError("Mission service is unavailable.", 503);
  }
}
