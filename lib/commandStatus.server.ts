import "server-only";

import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { githubApiHeaders, resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import { getCommandDeadline, normalizeRepositoryFullName } from "@/lib/commandExecutionPolicy";
import { isPushTerminalStatus, sendJobFinishedPush } from "@/lib/pushNotifications.server";

export const COMMAND_JOB_COLUMNS = "id,title,repo_full_name,tasks,status,workflow_run_id,workflow_url,progress,last_error,created_at,started_at,deadline_at,completed_at";
/** Includes the live output; only exists after migrations/021_command_runner_v3.sql. */
export const COMMAND_JOB_COLUMNS_LIVE = COMMAND_JOB_COLUMNS + ",log_tail";

/** Runs a job query with the live-output column, falling back to the old columns when it does not exist yet. */
export async function queryCommandJobs<T>(run: (columns: string) => PromiseLike<{ data: T | null; error: { message?: string } | null }>) {
  const live = await run(COMMAND_JOB_COLUMNS_LIVE);
  if (live.error && /log_tail|column/i.test(live.error.message ?? "")) return run(COMMAND_JOB_COLUMNS);
  return live;
}

async function githubJson(url: string, token: string) {
  const response = await fetch(url, {
    headers: githubApiHeaders(token, false),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

async function getGithubContext(userId: string, repoOverride: string) {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("github_connections")
    .select("access_token, installation_id, selected_repo")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("Could not read the connected GitHub account.");
  const repo = normalizeRepositoryFullName(repoOverride);
  if (!repo) throw new Error("Invalid repository.");

  let credential = await resolveGithubConnectionCredential({ installationId: data?.installation_id, encryptedOAuthToken: data?.access_token });
  if (!credential) throw new Error("Reconnect GitHub to authorize the command runner.");

  let access = await githubJson(`https://api.github.com/repos/${repo}`, credential.token);
  if (!access.response.ok && data?.access_token) {
    const oauth = await resolveGithubConnectionCredential({ encryptedOAuthToken: data.access_token });
    if (oauth) {
      const oauthAccess = await githubJson(`https://api.github.com/repos/${repo}`, oauth.token);
      if (oauthAccess.response.ok) {
        credential = oauth;
        access = oauthAccess;
      }
    }
  }
  if (!access.response.ok) throw new Error("This repository is not accessible through your connected GitHub account or App installation.");
  return { token: credential.token, repo };
}

/** A dispatched job whose workflow run cannot be found after this long is treated as lost. */
export const COMMAND_QUEUE_LOST_AFTER_MS = 15 * 60_000;

export function isStaleUnmatchedJob(createdAt: unknown, now = Date.now()): boolean {
  const created = typeof createdAt === "string" ? Date.parse(createdAt) : NaN;
  return Number.isFinite(created) && now - created >= COMMAND_QUEUE_LOST_AFTER_MS;
}

/**
 * Refreshes a queued/running job from GitHub Actions and persists the result.
 * Mutates and returns `job`. Never throws: a failed refresh leaves the stored row as is.
 */
export async function refreshCommandJobFromGithub<T extends Record<string, any>>(userId: string, job: T): Promise<T> {
  if (!["queued", "running"].includes(job.status)) return job;
  const admin = getSupabaseAdmin();
  const id = String(job.id);
  try {
    const github = await getGithubContext(userId, job.repo_full_name);
    let run: any = null;
    // Only a successful run-list answer may conclude that "no run exists": a 5xx/rate-limit says nothing.
    let runListOk = false;
    if (job.workflow_run_id) {
      const fetched = await githubJson(`https://api.github.com/repos/${github.repo}/actions/runs/${job.workflow_run_id}`, github.token);
      if (fetched.response.ok) run = fetched.payload;
    } else {
      const fetched = await githubJson(
        `https://api.github.com/repos/${github.repo}/actions/workflows/kyvorix-environment-runner.yml/runs?event=workflow_dispatch&per_page=100`,
        github.token,
      );
      if (fetched.response.status === 403) {
        (job as any).last_error = "GitHub status tracking requires Actions: read permission on this repository.";
        return job;
      }
      runListOk = fetched.response.ok;
      const runs = Array.isArray(fetched.payload?.workflow_runs) ? fetched.payload.workflow_runs : [];
      run = runs.find((item: any) => item.display_title === `KYVORIX Environment ${id}` || item.name === `KYVORIX Environment ${id}` || String(item.display_title ?? "").includes(id)) ?? null;
    }

    if (run) {
      const jobsResponse = await githubJson(`https://api.github.com/repos/${github.repo}/actions/runs/${run.id}/jobs?per_page=100`, github.token);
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

      // Once the runner reports its own steps live, GitHub's coarser step list must not overwrite them.
      const liveReported = typeof job.log_tail === "string" && job.log_tail.length > 0;
      // A run that failed before the orchestrator could report anything still gets a readable reason.
      const failedStep = progress.find((step: { conclusion: string | null }) => step.conclusion === "failure") as { name: string } | undefined;
      const failureNote = nextStatus === "failed" && !job.last_error
        ? {
            last_error: failedStep
              ? `The GitHub step "${failedStep.name}" failed${liveReported ? "" : " before KYVORIX could report any output"}. Open the GitHub run for the full log.`
              : "The GitHub run failed. Open the GitHub run for the full log.",
          }
        : {};
      const update = {
        ...failureNote,
        status: nextStatus,
        workflow_run_id: run.id,
        workflow_url: run.html_url ?? null,
        ...(liveReported ? {} : { progress }),
        started_at: startedAt ?? null,
        deadline_at: deadlineAt,
        completed_at: ["completed", "failed", "cancelled", "timed_out"].includes(nextStatus)
          ? (run.updated_at ?? new Date().toISOString()) : null,
        updated_at: new Date().toISOString(),
      };
      const previousStatus = job.status;
      await admin.from("command_execution_jobs").update(update).eq("id", id).eq("user_id", userId);
      Object.assign(job, update);
      // Phone notification: only on the one transition from an active run to a finished one. Fire-and-forget.
      if (isPushTerminalStatus(nextStatus) && ["queued", "running"].includes(previousStatus)) {
        void sendJobFinishedPush(userId, id, nextStatus);
      }
    } else if (runListOk && !job.workflow_run_id && job.status === "queued" && isStaleUnmatchedJob(job.created_at)) {
      // The workflow run never showed up (dispatch lost, workflow disabled, run list rolled over). Without this
      // the job would sit in "queued" forever and keep occupying one of the user's concurrent-task slots.
      const now = new Date().toISOString();
      const update = {
        status: "failed",
        last_error: "GitHub never started this task (no workflow run was found). Nothing ran; you can request it again.",
        completed_at: now,
        updated_at: now,
      };
      const { error: staleError } = await admin.from("command_execution_jobs").update(update).eq("id", id).eq("user_id", userId).eq("status", "queued");
      if (!staleError) Object.assign(job, update);
    }
  } catch (error) {
    console.warn("[command-execution:poll]", error instanceof Error ? error.message : "Unknown status error");
  }
  return job;
}
