import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { githubApiHeaders, resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import { normalizeCommandTasks, getCommandDeadline, ENVIRONMENT_ACCESS_DISABLED_MESSAGE } from "@/lib/commandExecutionPolicy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RUNNER_REPOSITORY = process.env.KYVORIX_COMMAND_RUNNER_REPOSITORY ?? "sumithk850-debug/Nexo-app";
const MAX_ACTIVE_JOBS = 1;

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function getGithubContext(userId: string, repoOverride?: string) {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("github_connections")
    .select("access_token, installation_id, selected_repo")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("Could not read the connected GitHub account.");
  if (!repoOverride && !data?.selected_repo) throw new Error("Connect GitHub and select the KYVORIX repository before running commands.");
  const repo = repoOverride ?? data?.selected_repo ?? "";
  if (repo.toLowerCase() !== RUNNER_REPOSITORY.toLowerCase()) {
    throw new Error(`Select the KYVORIX runner repository (${RUNNER_REPOSITORY}) in Settings → GitHub.`);
  }
  const credential = await resolveGithubConnectionCredential({
    installationId: data?.installation_id,
    encryptedOAuthToken: data?.access_token,
  });
  if (!credential) throw new Error("Reconnect GitHub to authorize the command runner.");
  return { token: credential.token, repo };
}

async function githubJson(url: string, token: string, init?: RequestInit) {
  const response = await fetch(url, {
    ...init,
    headers: githubApiHeaders(token, Boolean(init?.body)),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  let body: { action?: unknown; id?: unknown; tasks?: unknown; title?: unknown };
  try { body = await req.json(); } catch { return errorResponse("Invalid command task request.", 400); }

  if (body.action === "cancel") {
    const id = typeof body.id === "string" ? body.id : "";
    if (!isUuid(id)) return errorResponse("A valid command task ID is required.", 400);
    const admin = getSupabaseAdmin();
    const { data: job, error: readError } = await admin
      .from("command_execution_jobs")
      .select("id,status,repo_full_name,workflow_run_id")
      .eq("id", id)
      .eq("user_id", auth.user.id)
      .maybeSingle();
    if (readError) return errorResponse("Could not read the command task.", 503);
    if (!job) return errorResponse("Command task not found.", 404);
    if (!["queued", "running"].includes(job.status)) return NextResponse.json({ status: job.status });
    if (!job.workflow_run_id) return errorResponse("The runner is still starting. Refresh and try cancellation again shortly.", 409);
    let github: { token: string; repo: string };
    try { github = await getGithubContext(auth.user.id, job.repo_full_name); }
    catch { return errorResponse("Reconnect GitHub before cancelling this command task.", 409); }
    const cancelled = await githubJson(
      `https://api.github.com/repos/${job.repo_full_name}/actions/runs/${job.workflow_run_id}/cancel`,
      github.token,
      { method: "POST" }
    );
    if (![202, 204].includes(cancelled.response.status)) {
      return errorResponse(cancelled.response.status === 403
        ? "GitHub cancellation is not permitted. The connected GitHub App needs Actions: write permission."
        : `GitHub could not cancel this task (HTTP ${cancelled.response.status}).`, 503);
    }
    await admin.from("command_execution_jobs").update({
      status: "cancelled",
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", id).eq("user_id", auth.user.id);
    return NextResponse.json({ status: "cancelled" }, { headers: { "Cache-Control": "no-store" } });
  }
  if (body.action !== undefined) return errorResponse("Unsupported command task action.", 400);

  const tasks = normalizeCommandTasks(body.tasks);
  if (!tasks) return errorResponse("Choose one or more approved development tasks. Arbitrary shell commands are not accepted.", 400);

  const admin = getSupabaseAdmin();
  const { data: settings, error: settingsError } = await admin
    .from("user_settings")
    .select("environment_access_enabled")
    .eq("user_id", auth.user.id)
    .maybeSingle();

  if (settingsError) {
    console.error("[command-execution:settings]", settingsError.message);
    return errorResponse("Could not verify Environment Access. Command execution is blocked.", 503);
  }
  if (settings?.environment_access_enabled !== true) {
    return errorResponse(ENVIRONMENT_ACCESS_DISABLED_MESSAGE, 403);
  }

  let github: { token: string; repo: string };
  try {
    github = await getGithubContext(auth.user.id);
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : "GitHub connection is unavailable.", 409);
  }

  const idempotencyKey = req.headers.get("idempotency-key")?.trim() ?? null;
  if (idempotencyKey && !/^[A-Za-z0-9:_-]{8,120}$/.test(idempotencyKey)) {
    return errorResponse("Invalid task request identifier.", 400);
  }
  if (idempotencyKey) {
    const { data: existing, error } = await admin
      .from("command_execution_jobs")
      .select("id,status,workflow_url,created_at")
      .eq("user_id", auth.user.id)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (error) return errorResponse("Could not safely verify the previous task request.", 503);
    if (existing) return NextResponse.json({ job: existing }, { headers: { "Cache-Control": "no-store" } });
  }

  const { count, error: countError } = await admin
    .from("command_execution_jobs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", auth.user.id)
    .in("status", ["queued", "running"]);
  if (countError) return errorResponse("Could not check the active command limit.", 503);
  if ((count ?? 0) >= MAX_ACTIVE_JOBS) return errorResponse("One command task is already active. Wait for it to finish before starting another.", 429);

  const id = randomUUID();
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : "Development task";
  const { data: job, error: insertError } = await admin
    .from("command_execution_jobs")
    .insert({
      id,
      user_id: auth.user.id,
      idempotency_key: idempotencyKey,
      repo_full_name: github.repo,
      tasks,
      title: title || "Development task",
      status: "queued",
    })
    .select("id,status,created_at")
    .single();

  if (insertError || !job) {
    console.error("[command-execution:create]", insertError?.message ?? "No row returned");
    return errorResponse(insertError?.code === "23505"
      ? "A command task is already active. Refresh the task panel."
      : "Could not queue the command task.", insertError?.code === "23505" ? 429 : 503);
  }

  // Confirm that the trusted runner workflow is installed on the repository's
  // default branch before dispatching an event that could otherwise be ignored.
  const workflowPath = `${RUNNER_REPOSITORY}/contents/.github/workflows/kyvorix-command-runner.yml`;
  const workflow = await githubJson(`https://api.github.com/repos/${workflowPath}`, github.token);
  if (!workflow.response.ok) {
    await admin.from("command_execution_jobs").update({
      status: "failed",
      last_error: "The KYVORIX command runner workflow is not installed on the repository default branch.",
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", id);
    return errorResponse("The KYVORIX command runner workflow is not installed on the selected repository's default branch yet.", 409);
  }

  const dispatch = await githubJson(`https://api.github.com/repos/${RUNNER_REPOSITORY}/dispatches`, github.token, {
    method: "POST",
    body: JSON.stringify({
      event_type: "kyvorix-command",
      client_payload: { job_id: id, tasks },
    }),
  });

  if (dispatch.response.status !== 204) {
    const status = dispatch.response.status;
    await admin.from("command_execution_jobs").update({
      status: "failed",
      last_error: status === 403
        ? "The connected GitHub App needs repository Contents: write permission to dispatch the runner."
        : `GitHub rejected the command dispatch (HTTP ${status}).`,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", id);
    return errorResponse(status === 403
      ? "GitHub command dispatch is not permitted. The connected GitHub App needs Contents: write permission for this repository."
      : "GitHub could not start the command runner. Please check the repository connection.", 503);
  }

  return NextResponse.json({ job }, { status: 202, headers: { "Cache-Control": "no-store" } });
}

export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const id = req.nextUrl.searchParams.get("id");
  const admin = getSupabaseAdmin();
  if (!id) {
    const { data: jobs, error: listError } = await admin
      .from("command_execution_jobs")
      .select("id,title,repo_full_name,tasks,status,workflow_run_id,workflow_url,progress,last_error,created_at,started_at,deadline_at,completed_at")
      .eq("user_id", auth.user.id)
      .order("created_at", { ascending: false })
      .limit(10);
    if (listError) return errorResponse("Could not load command task history.", 503);
    return NextResponse.json({ jobs: jobs ?? [] }, { headers: { "Cache-Control": "no-store" } });
  }
  if (!isUuid(id)) return errorResponse("A valid command task ID is required.", 400);

  const { data: job, error } = await admin
    .from("command_execution_jobs")
    .select("id,title,repo_full_name,tasks,status,workflow_run_id,workflow_url,progress,last_error,created_at,started_at,deadline_at,completed_at")
    .eq("id", id)
    .eq("user_id", auth.user.id)
    .maybeSingle();
  if (error) return errorResponse("Could not load command task status.", 503);
  if (!job) return errorResponse("Command task not found.", 404);

  if (["queued", "running"].includes(job.status)) {
    try {
      const github = await getGithubContext(auth.user.id, job.repo_full_name);
      let run: any = null;
      if (job.workflow_run_id) {
        const fetched = await githubJson(`https://api.github.com/repos/${job.repo_full_name}/actions/runs/${job.workflow_run_id}`, github.token);
        if (fetched.response.ok) run = fetched.payload;
      } else {
        const fetched = await githubJson(`https://api.github.com/repos/${job.repo_full_name}/actions/runs?event=repository_dispatch&per_page=100`, github.token);
        if (fetched.response.status === 403) {
          const message = "GitHub status tracking requires Actions: read permission on the connected GitHub App.";
          await admin.from("command_execution_jobs").update({ last_error: message, updated_at: new Date().toISOString() }).eq("id", id);
          job.last_error = message;
          return NextResponse.json({ job }, { headers: { "Cache-Control": "no-store" } });
        }
        const runs = Array.isArray(fetched.payload?.workflow_runs) ? fetched.payload.workflow_runs : [];
        run = runs.find((item: any) => item.name === `KYVORIX Command ${id}`) ?? null;
      }

      if (run) {
        const jobsResponse = await githubJson(`https://api.github.com/repos/${job.repo_full_name}/actions/runs/${run.id}/jobs?per_page=100`, github.token);
        if (jobsResponse.response.status === 403) {
          const message = "GitHub step-level progress requires Actions: read permission on the connected GitHub App.";
          await admin.from("command_execution_jobs").update({ last_error: message, updated_at: new Date().toISOString() }).eq("id", id);
          job.last_error = message;
        }
        const jobs = Array.isArray(jobsResponse.payload?.jobs) ? jobsResponse.payload.jobs : [];
        const progress = jobs.flatMap((item: any) => (Array.isArray(item.steps) ? item.steps : []).map((step: any) => ({
          name: String(step.name ?? "Runner step").slice(0, 120),
          status: String(step.status ?? "queued"),
          conclusion: step.conclusion ?? null,
        }))).slice(0, 40);
        const startedAt = run.run_started_at ?? job.started_at;
        const deadlineAt = startedAt ? getCommandDeadline(startedAt).toISOString() : null;
        const timedOut = Boolean(deadlineAt && Date.now() >= Date.parse(deadlineAt) && run.status !== "completed");
        let nextStatus = job.status;
        if (timedOut) nextStatus = "timed_out";
        else if (run.status === "in_progress") nextStatus = "running";
        else if (run.status === "completed") {
          nextStatus = run.conclusion === "success" ? "completed"
            : run.conclusion === "cancelled" ? "cancelled"
            : run.conclusion === "timed_out" ? "timed_out"
            : "failed";
        }

        const update = {
          status: nextStatus,
          workflow_run_id: run.id,
          workflow_url: run.html_url ?? null,
          progress,
          started_at: startedAt ?? null,
          deadline_at: deadlineAt,
          completed_at: nextStatus === "completed" || nextStatus === "failed" || nextStatus === "cancelled" || nextStatus === "timed_out"
            ? (run.updated_at ?? new Date().toISOString()) : null,
          updated_at: new Date().toISOString(),
        };
        await admin.from("command_execution_jobs").update(update).eq("id", id).eq("user_id", auth.user.id);
        Object.assign(job, update);
      }
    } catch (error) {
      console.warn("[command-execution:poll]", error instanceof Error ? error.message : "Unknown status error");
    }
  }

  return NextResponse.json({ job }, { headers: { "Cache-Control": "no-store" } });
}
