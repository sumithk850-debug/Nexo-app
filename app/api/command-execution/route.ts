import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { githubApiHeaders, resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import { getCommandDeadline, normalizeRepositoryFullName } from "@/lib/commandExecutionPolicy";
import { CommandExecutionError, queueCommandExecutionForUser } from "@/lib/commandExecution.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  const repo = normalizeRepositoryFullName(repoOverride ?? data?.selected_repo);
  if (!repo) throw new Error("Connect GitHub and select an authorized repository before running commands.");

  let credential = await resolveGithubConnectionCredential({
    installationId: data?.installation_id,
    encryptedOAuthToken: data?.access_token,
  });
  if (!credential) throw new Error("Reconnect GitHub to authorize the command runner.");

  let access = await githubJson(`https://api.github.com/repos/${repo}`, credential.token);
  if (!access.response.ok && data?.access_token) {
    const oauthCredential = await resolveGithubConnectionCredential({ encryptedOAuthToken: data.access_token });
    if (oauthCredential) {
      const oauthAccess = await githubJson(`https://api.github.com/repos/${repo}`, oauthCredential.token);
      if (oauthAccess.response.ok) {
        credential = oauthCredential;
        access = oauthAccess;
      }
    }
  }
  if (!access.response.ok) throw new Error("This repository is not accessible through your connected GitHub account or App installation.");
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

  let body: { action?: unknown; id?: unknown; tasks?: unknown; title?: unknown; repository?: unknown };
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
      `https://api.github.com/repos/${github.repo}/actions/runs/${job.workflow_run_id}/cancel`,
      github.token,
      { method: "POST" },
    );
    if (![202, 204].includes(cancelled.response.status)) {
      return errorResponse(cancelled.response.status === 403
        ? "GitHub cancellation requires Actions: write permission on this repository."
        : `GitHub could not cancel this task (HTTP ${cancelled.response.status}).`, 503);
    }
    await admin.from("command_execution_jobs").update({
      status: "cancelled",
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", id).eq("user_id", auth.user.id);
    return NextResponse.json({ status: "cancelled" }, { headers: { "Cache-Control": "no-store" } });
  }

  try {
    const queued = await queueCommandExecutionForUser({
      userId: auth.user.id,
      tasks: body.tasks,
      repository: body.repository,
      title: typeof body.title === "string" ? body.title : undefined,
      idempotencyKey: req.headers.get("idempotency-key"),
    });
    return NextResponse.json(queued, {
      status: queued.reused ? 200 : 202,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof CommandExecutionError) return errorResponse(error.message, error.status);
    console.error("[command-execution:dispatch]", error instanceof Error ? error.message : "Unknown error");
    return errorResponse("Could not start the command runner. Please try again.", 503);
  }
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
        const fetched = await githubJson(
          `https://api.github.com/repos/${github.repo}/actions/runs/${job.workflow_run_id}`,
          github.token,
        );
        if (fetched.response.ok) run = fetched.payload;
      } else {
        const fetched = await githubJson(
          `https://api.github.com/repos/${github.repo}/actions/workflows/kyvorix-environment-runner.yml/runs?event=workflow_dispatch&per_page=100`,
          github.token,
        );
        if (fetched.response.status === 403) {
          job.last_error = "GitHub status tracking requires Actions: read permission on this repository.";
          return NextResponse.json({ job }, { headers: { "Cache-Control": "no-store" } });
        }
        const runs = Array.isArray(fetched.payload?.workflow_runs) ? fetched.payload.workflow_runs : [];
        run = runs.find((item: any) => item.display_title === `KYVORIX Environment ${id}` || item.name === `KYVORIX Environment ${id}` || String(item.display_title ?? "").includes(id)) ?? null;
      }

      if (run) {
        const jobsResponse = await githubJson(
          `https://api.github.com/repos/${github.repo}/actions/runs/${run.id}/jobs?per_page=100`,
          github.token,
        );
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
          completed_at: ["completed", "failed", "cancelled", "timed_out"].includes(nextStatus)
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
