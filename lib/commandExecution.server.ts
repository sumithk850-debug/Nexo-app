import "server-only";

import { randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { githubApiHeaders, resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import {
  ENVIRONMENT_ACCESS_DISABLED_MESSAGE,
  normalizeCommandTasks,
  normalizeRepositoryFullName,
} from "@/lib/commandExecutionPolicy";

const RUNNER_WORKFLOW = ".github/workflows/kyvorix-environment-runner.yml";

export class CommandExecutionError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "CommandExecutionError";
  }
}

async function githubRequest(url: string, token: string, init?: RequestInit) {
  const response = await fetch(url, {
    ...init,
    headers: githubApiHeaders(token, Boolean(init?.body)),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

/**
 * Shared command dispatcher used by every model. It validates the user's
 * opt-in, obtains that user's GitHub credential, verifies repository access,
 * and dispatches only a fixed task-ID list to a workflow installed in that repo.
 */
export async function queueCommandExecutionForUser(input: {
  userId: string;
  tasks: unknown;
  repository?: unknown;
  title?: string;
  idempotencyKey?: string | null;
}) {
  const tasks = normalizeCommandTasks(input.tasks);
  if (!tasks) {
    throw new CommandExecutionError("Choose one or more approved development task IDs. Arbitrary shell commands are not accepted.", 400);
  }

  const admin = getSupabaseAdmin();
  const { data: settings, error: settingsError } = await admin
    .from("user_settings")
    .select("environment_access_enabled")
    .eq("user_id", input.userId)
    .maybeSingle();

  if (settingsError) {
    console.error("[command-execution:settings]", settingsError.message);
    throw new CommandExecutionError("Could not verify Environment Access. Command execution is blocked.", 503);
  }
  if (settings?.environment_access_enabled !== true) {
    throw new CommandExecutionError(ENVIRONMENT_ACCESS_DISABLED_MESSAGE, 403);
  }

  const { data: connection, error: connectionError } = await admin
    .from("github_connections")
    .select("access_token, installation_id, selected_repo")
    .eq("user_id", input.userId)
    .maybeSingle();
  if (connectionError) throw new CommandExecutionError("Could not read the connected GitHub account.", 503);
  if (!connection?.selected_repo) {
    throw new CommandExecutionError("Connect GitHub and select a repository before running development tasks.", 409);
  }

  const repo = normalizeRepositoryFullName(input.repository ?? connection.selected_repo);
  if (!repo) throw new CommandExecutionError("Choose a valid GitHub repository in owner/repository format.", 400);

  let credential = await resolveGithubConnectionCredential({
    installationId: connection.installation_id,
    encryptedOAuthToken: connection.access_token,
  });
  if (!credential) throw new CommandExecutionError("Reconnect GitHub to authorize repository access.", 409);

  let repositoryResponse = await githubRequest(`https://api.github.com/repos/${repo}`, credential.token);
  // An App installation token may be limited to a subset of repositories.
  // If it cannot see this target, retry with the user's encrypted OAuth grant.
  if (!repositoryResponse.response.ok && connection.access_token) {
    const oauthCredential = await resolveGithubConnectionCredential({ encryptedOAuthToken: connection.access_token });
    if (oauthCredential) {
      const oauthResponse = await githubRequest(`https://api.github.com/repos/${repo}`, oauthCredential.token);
      if (oauthResponse.response.ok) {
        credential = oauthCredential;
        repositoryResponse = oauthResponse;
      }
    }
  }
  if (!repositoryResponse.response.ok) {
    const status = repositoryResponse.response.status;
    throw new CommandExecutionError(
      status === 404 || status === 403
        ? "This repository is not accessible through your connected GitHub account or App installation. Check repository access and reconnect if needed."
        : `GitHub could not verify repository access (HTTP ${status}).`,
      status === 404 || status === 403 ? 403 : 503,
    );
  }

  const defaultBranch = typeof repositoryResponse.payload?.default_branch === "string"
    ? repositoryResponse.payload.default_branch
    : "";
  if (!defaultBranch) throw new CommandExecutionError("GitHub did not return a default branch for this repository.", 409);

  const idempotencyKey = input.idempotencyKey?.trim() || null;
  if (idempotencyKey && !/^[A-Za-z0-9:_-]{8,120}$/.test(idempotencyKey)) {
    throw new CommandExecutionError("Invalid task request identifier.", 400);
  }
  if (idempotencyKey) {
    const { data: existing, error } = await admin
      .from("command_execution_jobs")
      .select("id,status,workflow_url,created_at")
      .eq("user_id", input.userId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (error) throw new CommandExecutionError("Could not safely verify the previous task request.", 503);
    if (existing) return { job: existing, reused: true };
  }

  const { count, error: countError } = await admin
    .from("command_execution_jobs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", input.userId)
    .in("status", ["queued", "running"]);
  if (countError) throw new CommandExecutionError("Could not check the active task limit.", 503);
  if ((count ?? 0) >= 1) {
    throw new CommandExecutionError("One command task is already active. Wait for it to finish before starting another.", 429);
  }

  const id = randomUUID();
  const title = typeof input.title === "string" ? input.title.trim().slice(0, 120) : "Development task";
  const { data: job, error: insertError } = await admin
    .from("command_execution_jobs")
    .insert({
      id,
      user_id: input.userId,
      idempotency_key: idempotencyKey,
      repo_full_name: repo,
      tasks,
      title: title || "Development task",
      status: "queued",
    })
    .select("id,title,tasks,repo_full_name,status,created_at")
    .single();

  if (insertError || !job) {
    console.error("[command-execution:create]", insertError?.message ?? "No row returned");
    throw new CommandExecutionError(insertError?.code === "23505"
      ? "One command task is already active. Refresh the task panel."
      : "Could not queue the command task.", insertError?.code === "23505" ? 429 : 503);
  }

  const workflow = await githubRequest(
    `https://api.github.com/repos/${repo}/contents/${RUNNER_WORKFLOW}`,
    credential.token,
  );
  if (!workflow.response.ok) {
    const message = `Install the KYVORIX workflow template at ${RUNNER_WORKFLOW} on the repository default branch, then try again.`;
    await admin.from("command_execution_jobs").update({
      status: "failed",
      last_error: message,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", id);
    throw new CommandExecutionError(message, 409);
  }

  const dispatch = await githubRequest(
    `https://api.github.com/repos/${repo}/actions/workflows/kyvorix-environment-runner.yml/dispatches`,
    credential.token,
    {
      method: "POST",
      body: JSON.stringify({
        ref: defaultBranch,
        inputs: { job_id: id, tasks: tasks.join(",") },
      }),
    },
  );

  if (dispatch.response.status !== 204) {
    const status = dispatch.response.status;
    const message = status === 403
      ? "The connected GitHub App needs Actions: write permission on this repository to start the isolated runner."
      : `GitHub rejected the runner dispatch (HTTP ${status}).`;
    await admin.from("command_execution_jobs").update({
      status: "failed",
      last_error: message,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", id);
    throw new CommandExecutionError(message, 503);
  }

  return { job, reused: false };
}
