import "server-only";

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import {
  COMMAND_EXECUTION_MAX_ACTIVE,
  ENVIRONMENT_ACCESS_DISABLED_MESSAGE,
  normalizeCommandTasks,
  normalizeCommandText,
  normalizePushBranch,
  normalizePushMessage,
  normalizeRepositoryFullName,
  normalizeScreenshotPaths,
  requiresChatApproval,
  validateTaskShape,
} from "@/lib/commandExecutionPolicy";
import { CommandExecutionError } from "@/lib/commandExecutionError";
import { createBrowserSession } from "@/lib/browserAgent.server";
import { isPublicWebUrl } from "@/lib/browserActions";
import { consumeApproval, createApprovalRequest, loadApprovedRequest } from "@/lib/commandApprovalStore.server";
import { getPublicSiteUrl } from "@/lib/siteUrl.server";
import { RUNNER_WORKFLOW_VERSION } from "@/lib/runnerWorkflowTemplate";
import { ensureRunnerWorkflow, githubRequest, RUNNER_WORKFLOW_FILE } from "@/lib/commandRunner.server";
import { getRepoToken } from "@/lib/githubRepoTokens.server";
import { putRepositorySecret } from "@/lib/githubSecrets.server";
import { queryCommandJobs, refreshCommandJobFromGithub } from "@/lib/commandStatus.server";

export const TARGET_TOKEN_SECRET_NAME = "KYVORIX_TARGET_TOKEN";

export { CommandExecutionError };

type RepoAccess = { token: string; payload: Record<string, unknown>; source: "connection" | "stored-token" };

export function normalizeTargetRef(value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") throw new CommandExecutionError("The branch or tag name is not valid.", 400);
  const ref = value.trim();
  if (!ref) return "";
  if (!/^[A-Za-z0-9_./-]{1,200}$/.test(ref) || ref.includes("..") || ref.startsWith("-") || ref.startsWith("/")) {
    throw new CommandExecutionError("The branch or tag name is not valid.", 400);
  }
  return ref;
}

function canWrite(payload: Record<string, unknown>, assumeWhenMissing: boolean): boolean {
  const permissions = payload.permissions as Record<string, unknown> | undefined;
  if (!permissions || typeof permissions !== "object") return assumeWhenMissing;
  return permissions.push === true || permissions.admin === true || permissions.maintain === true;
}

/**
 * Finds a credential that can read `repo`: the GitHub App installation first,
 * then the user's OAuth grant. Returns the last HTTP status when nothing works.
 */
async function readWithConnection(
  repo: string,
  connection: { access_token: string | null; installation_id: number | string | null },
): Promise<{ ok: true; access: RepoAccess; appOnly: boolean } | { ok: false; status: number } | { ok: false; status: 0; noCredential: true }> {
  const primary = await resolveGithubConnectionCredential({
    installationId: connection.installation_id == null ? null : String(connection.installation_id),
    encryptedOAuthToken: connection.access_token,
  });
  if (!primary) return { ok: false, status: 0, noCredential: true };

  let result = await githubRequest(`https://api.github.com/repos/${repo}`, primary.token);
  if (result.response.ok) {
    return { ok: true, access: { token: primary.token, payload: result.payload ?? {}, source: "connection" }, appOnly: !connection.access_token };
  }
  let status = result.response.status;
  // An App installation token may be limited to a subset of repositories: retry with the OAuth grant.
  if (connection.access_token) {
    const oauth = await resolveGithubConnectionCredential({ encryptedOAuthToken: connection.access_token });
    if (oauth && oauth.token !== primary.token) {
      result = await githubRequest(`https://api.github.com/repos/${repo}`, oauth.token);
      if (result.response.ok) {
        return { ok: true, access: { token: oauth.token, payload: result.payload ?? {}, source: "connection" }, appOnly: false };
      }
      status = result.response.status;
    }
  }
  return { ok: false, status };
}

async function failJob(admin: ReturnType<typeof getSupabaseAdmin>, id: string, message: string) {
  await admin.from("command_execution_jobs").update({
    status: "failed",
    last_error: message,
    completed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("id", id);
}

/**
 * Shared command dispatcher used by every model.
 *
 * - Validates the user's Environment Access opt-in and a fixed list of task IDs.
 * - Works for any repository. When the user can write to the target, the runner
 *   workflow lives in that repository ("in-repo" mode). Otherwise the runner
 *   lives in the user's own selected repository ("host" mode) and clones the
 *   target from there, using a short-lived per-repository token for private repos.
 * - Installs / upgrades / enables the runner workflow on demand.
 */
export async function queueCommandExecutionForUser(input: {
  userId: string;
  tasks: unknown;
  repository?: unknown;
  ref?: unknown;
  /** Shell command for the "command" task. Only runs after the user confirmed it in the chat. */
  command?: unknown;
  /** Branch for the "push" task. Only runs after the user confirmed it in the chat. */
  pushBranch?: unknown;
  pushMessage?: unknown;
  /** Pages for the "screenshot" task (same-site paths, at most three). Defaults to "/". */
  screenshotPaths?: unknown;
  /** Goal and first page for the "browse" task. */
  browseGoal?: unknown;
  browseUrl?: unknown;
  /** Reference returned by an earlier call that needed the user's permission. */
  approvalId?: unknown;
  /** The user's real latest chat message and when this turn began (used to verify approval). */
  userMessage?: string;
  turnStartedAt?: number;
  title?: string;
  idempotencyKey?: string | null;
  /** Test seam: replaces the wait between workflow-indexing retries. */
  sleep?: (ms: number) => Promise<void>;
}) {
  let tasks = normalizeCommandTasks(input.tasks);
  if (!tasks && !input.approvalId) {
    throw new CommandExecutionError("Choose one or more valid task IDs (clone, audit, install, build, lint, test, inspect, git-status, diff-check, screenshot, command, push).", 400);
  }
  let targetRef = normalizeTargetRef(input.ref);
  let command = normalizeCommandText(input.command);
  let pushBranch = normalizePushBranch(input.pushBranch);
  let pushMessage = normalizePushMessage(input.pushMessage);
  if (command === null) throw new CommandExecutionError("The command is empty, too long (maximum 4000 characters) or contains invalid characters.", 400);
  if (pushBranch === null) throw new CommandExecutionError("The branch name is not valid.", 400);
  const screenshotPaths = normalizeScreenshotPaths(input.screenshotPaths);
  if (screenshotPaths === null) throw new CommandExecutionError("screenshot_paths must be at most 3 same-site paths such as /, /login or /pricing.", 400);
  let repositoryInput: unknown = input.repository;
  let approval: Awaited<ReturnType<typeof loadApprovedRequest>> | null = null;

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
    throw new CommandExecutionError(ENVIRONMENT_ACCESS_DISABLED_MESSAGE, 403, "environment_access_disabled");
  }

  const { data: connection, error: connectionError } = await admin
    .from("github_connections")
    .select("access_token, installation_id, selected_repo")
    .eq("user_id", input.userId)
    .maybeSingle();
  if (connectionError) throw new CommandExecutionError("Could not read the connected GitHub account.", 503);
  if (!connection) {
    throw new CommandExecutionError("Connect GitHub before running development tasks.", 409, "github_not_connected");
  }

  // A confirmed request replaces whatever the model passes now: the server runs exactly what the
  // user was shown, never a command the model wrote after the user said yes.
  if (input.approvalId !== undefined && input.approvalId !== null && input.approvalId !== "") {
    approval = await loadApprovedRequest(admin, {
      userId: input.userId,
      approvalId: String(input.approvalId),
      userMessage: input.userMessage,
      turnStartedAt: input.turnStartedAt,
    });
    tasks = normalizeCommandTasks(approval.tasks);
    targetRef = approval.target_ref ?? "";
    command = approval.command ?? "";
    pushBranch = approval.push_branch ?? "";
    pushMessage = approval.push_message ?? "";
    repositoryInput = approval.repo_full_name;
  }
  if (!tasks) throw new CommandExecutionError("Choose one or more valid task IDs.", 400);
  const shapeError = validateTaskShape(tasks, command, pushBranch);
  if (shapeError) throw new CommandExecutionError(shapeError, 400);

  const browseGoal = tasks.includes("browse") && typeof input.browseGoal === "string" ? input.browseGoal.trim().slice(0, 1500) : "";
  if (tasks.includes("browse") && (!browseGoal || !isPublicWebUrl(input.browseUrl))) {
    throw new CommandExecutionError("The browse task needs browse_goal (what to do) and browse_url (a public http or https address to start from).", 400);
  }

  const requested = repositoryInput ?? connection.selected_repo;
  const target = normalizeRepositoryFullName(requested);
  if (!requested) {
    throw new CommandExecutionError("Connect GitHub and select a repository (or name one as owner/repository) before running development tasks.", 409, "repository_required");
  }
  if (!target) throw new CommandExecutionError("Choose a valid GitHub repository in owner/repository format.", 400);

  // ---- Who can read the target? ------------------------------------------------
  const viaConnection = await readWithConnection(target, connection);
  if (!viaConnection.ok && viaConnection.status === 0) {
    throw new CommandExecutionError("Reconnect GitHub to authorize repository access.", 409, "github_reconnect");
  }

  let access: RepoAccess | null = viaConnection.ok ? viaConnection.access : null;
  let connectionStatus = viaConnection.ok ? 200 : viaConnection.status;
  if (!access) {
    const stored = await getRepoToken(input.userId, target);
    if (stored) {
      const check = await githubRequest(`https://api.github.com/repos/${target}`, stored.token);
      if (check.response.ok) access = { token: stored.token, payload: check.payload ?? {}, source: "stored-token" };
      else connectionStatus = check.response.status;
    }
  }
  if (!access) {
    if (connectionStatus === 404 || connectionStatus === 403 || connectionStatus === 401) {
      throw new CommandExecutionError(
        `KYVORIX cannot read ${target} with the connected GitHub account. If it is private, a short-lived read-only token for this one repository is needed. Use the secure token panel; never paste the token in chat.`,
        403,
        "token_required",
        { repository: target },
      );
    }
    throw new CommandExecutionError(`GitHub could not verify repository access (HTTP ${connectionStatus}).`, 503);
  }

  const targetDefaultBranch = typeof access.payload.default_branch === "string" ? access.payload.default_branch : "";
  if (!targetDefaultBranch) throw new CommandExecutionError("GitHub did not return a default branch for this repository.", 409);
  const targetIsPrivate = access.payload.private === true;

  // A branch, tag or commit that does not exist would only fail later inside the GitHub run with a cryptic git
  // error. Check it first and tell the user (and the model) what is available.
  if (targetRef) {
    const refCheck = await githubRequest(`https://api.github.com/repos/${target}/commits/${targetRef.split("/").map(encodeURIComponent).join("/")}`, access.token);
    if (refCheck.response.status === 404 || refCheck.response.status === 422) {
      throw new CommandExecutionError(
        `The branch, tag or commit "${targetRef}" was not found in ${target}. Its default branch is "${targetDefaultBranch}". Use that name (or leave the branch empty) and try again.`,
        404,
        "ref_not_found",
        { repository: target },
      );
    }
  }

  // ---- Where does the runner live? ---------------------------------------------
  // A stored fine-grained token may intentionally be the write credential for a
  // named repository. Read-only stored tokens remain in host mode and cannot
  // push; only the explicit push approval can use this capability.
  const writable = (access.source === "connection" && canWrite(access.payload, !viaConnection.ok ? false : viaConnection.appOnly))
    || (access.source === "stored-token" && canWrite(access.payload, false));
  let host: string;
  let hostToken: string;
  let hostDefaultBranch: string;
  let hostMode = false;
  if (writable) {
    host = target;
    hostToken = access.token;
    hostDefaultBranch = targetDefaultBranch;
  } else {
    hostMode = true;
    const selected = normalizeRepositoryFullName(connection.selected_repo);
    if (!selected) {
      throw new CommandExecutionError(
        `You can only read ${target}, so KYVORIX needs one of your own repositories to host the runner. Select a repository you can write to in the GitHub settings, then try again.`,
        409,
        "host_repository_required",
      );
    }
    if (selected.toLowerCase() === target.toLowerCase()) {
      throw new CommandExecutionError(
        `The connected GitHub account can only read ${target}, so KYVORIX cannot install its runner there. Select a repository you can write to in the GitHub settings, then try again.`,
        403,
        "runner_permission",
      );
    }
    const hostRead = await readWithConnection(selected, connection);
    if (!hostRead.ok) {
      throw new CommandExecutionError(`KYVORIX cannot reach your runner repository ${selected}. Check the GitHub connection and try again.`, 403, "runner_permission");
    }
    if (!canWrite(hostRead.access.payload, hostRead.appOnly)) {
      throw new CommandExecutionError(
        `The connected GitHub account cannot write to ${selected}, which KYVORIX needs for its runner. Select a repository you own or can write to, then try again.`,
        403,
        "runner_permission",
      );
    }
    host = selected;
    hostToken = hostRead.access.token;
    hostDefaultBranch = typeof hostRead.access.payload.default_branch === "string" ? hostRead.access.payload.default_branch : "";
    if (!hostDefaultBranch) throw new CommandExecutionError("GitHub did not return a default branch for the runner repository.", 409);
  }

  const useTargetToken = hostMode && (access.source === "stored-token" || targetIsPrivate);
  if (hostMode && targetIsPrivate && access.source !== "stored-token") {
    // The runner repository's own token cannot read some other private repository.
    throw new CommandExecutionError(
      `${target} is private and you only have read access, so the isolated runner needs a short-lived read-only token for it. Use the secure token panel; never paste the token in chat.`,
      403,
      "token_required",
      { repository: target },
    );
  }

  if (pushBranch && hostMode) {
    throw new CommandExecutionError(
      `A push needs write access to ${target}, and the connected GitHub account can only read it. Nothing was run.`,
      403,
      "push_needs_write",
    );
  }

  // ---- Permission in the chat (custom command / push) -----------------------------------
  if (requiresChatApproval(tasks) && !approval) {
    const lines = [
      `Repository: ${target}${targetRef ? ` (branch/tag: ${targetRef})` : ""}`,
      `Where it runs: an isolated GitHub Actions runner${hostMode ? ` hosted in ${host}` : ""}; no secrets are available to the command.`,
      tasks.filter((task) => task !== "command" && task !== "push").length ? `Built-in tasks first: ${tasks.filter((task) => task !== "command" && task !== "push").join(", ")}` : "",
      command ? `Command:\n${command}` : "",
      pushBranch ? `Then push every resulting change to branch "${pushBranch}" of ${target} with the commit message "${pushMessage || "KYVORIX: apply confirmed changes"}". ${pushBranch === targetDefaultBranch ? "WARNING: this is the default branch." : ""}`.trim() : "",
    ].filter(Boolean);
    const summary = lines.join("\n");
    const approvalId = await createApprovalRequest(admin, { userId: input.userId, repo: target, targetRef, tasks, command, pushBranch, pushMessage, summary });
    throw new CommandExecutionError(
      "The user must give permission in the chat before this runs. Show them the summary and ask plainly whether they give permission. After a clear yes, call this tool again with only the approval_id.",
      409,
      "approval_required",
      { approvalId, summary },
    );
  }

  // ---- Idempotency / limits ----------------------------------------------------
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
    if (existing && (existing.status === "failed" || existing.status === "cancelled")) {
      // A request that never ran (rejected dispatch, cancelled) may be retried: free its key instead of replaying the failure.
      await admin.from("command_execution_jobs").update({ idempotency_key: null }).eq("id", existing.id).eq("user_id", input.userId);
    } else if (existing) {
      return { job: existing, reused: true, runner: null };
    }
  }

  // Jobs that already finished on GitHub must not keep occupying a slot just because nobody opened the
  // status page: bring every active job up to date before counting.
  try {
    const { data: active } = await queryCommandJobs<Array<Record<string, any>>>((columns) => admin
      .from("command_execution_jobs")
      .select(columns)
      .eq("user_id", input.userId)
      .in("status", ["queued", "running"])
      .limit(10) as unknown as PromiseLike<{ data: Array<Record<string, any>> | null; error: { message?: string } | null }>);
    await Promise.all((active ?? []).slice(0, 10).map((activeJob) => refreshCommandJobFromGithub(input.userId, activeJob)));
  } catch (error) {
    console.warn("[command-execution:refresh-active]", error instanceof Error ? error.message : "unknown");
  }

  const { count, error: countError } = await admin
    .from("command_execution_jobs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", input.userId)
    .in("status", ["queued", "running"]);
  if (countError) throw new CommandExecutionError("Could not check the active task limit.", 503);
  if ((count ?? 0) >= COMMAND_EXECUTION_MAX_ACTIVE) {
    throw new CommandExecutionError(`${COMMAND_EXECUTION_MAX_ACTIVE} command tasks are already active. Wait for one to finish before starting another.`, 429, "task_already_active");
  }

  // ---- Runner on demand --------------------------------------------------------
  // Every dispatch carries the live-output inputs, so the workflow must be the current version.
  const runner = await ensureRunnerWorkflow({
    repo: host,
    token: hostToken,
    defaultBranch: hostDefaultBranch,
    minimumVersion: RUNNER_WORKFLOW_VERSION,
    sleep: input.sleep,
  });
  if (!runner.ok) {
    throw new CommandExecutionError(
      runner.message,
      runner.code === "runner_unavailable" ? 503 : 409,
      runner.code,
      runner.pullRequestUrl ? { pullRequestUrl: runner.pullRequestUrl } : undefined,
    );
  }

  if (useTargetToken && access.source === "stored-token") {
    try {
      const stored = await putRepositorySecret({ repo: host, name: TARGET_TOKEN_SECRET_NAME, value: access.token, token: hostToken });
      if (!stored.ok) {
        throw new CommandExecutionError(
          `KYVORIX could not hand the repository token to the runner in ${host}. The GitHub connection needs "Secrets: Read and write" on that repository.`,
          403,
          "runner_permission",
        );
      }
    } catch (error) {
      if (error instanceof CommandExecutionError) throw error;
      console.error("[command-execution:secret]", error instanceof Error ? error.message : "unknown");
      throw new CommandExecutionError(`KYVORIX could not hand the repository token to the runner in ${host}.`, 503);
    }
  }

  // ---- Job row + dispatch ------------------------------------------------------
  const id = randomUUID();
  const baseTitle = (typeof input.title === "string" ? input.title.trim() : "") || "Development task";
  const title = (hostMode ? `${baseTitle} · ${target}` : baseTitle).slice(0, 120);
  // Live output: the runner reports back with a one-time token; only its hash is stored.
  const callbackToken = randomBytes(24).toString("base64url");
  const jobRow = {
    id,
    user_id: input.userId,
    idempotency_key: idempotencyKey,
    repo_full_name: host,
    tasks,
    title,
    status: "queued",
  };
  const columns = "id,title,tasks,repo_full_name,status,created_at";
  let live = true;
  let { data: job, error: insertError } = await admin
    .from("command_execution_jobs")
    .insert({ ...jobRow, callback_hash: createHash("sha256").update(callbackToken).digest("hex") })
    .select(columns)
    .single();
  if (insertError && /callback_hash|column/i.test(insertError.message ?? "")) {
    // The v3 migration has not been run yet: queue without live output instead of failing.
    live = false;
    ({ data: job, error: insertError } = await admin.from("command_execution_jobs").insert(jobRow).select(columns).single());
  }

  if (insertError?.code === "23505" && idempotencyKey) {
    // Two identical requests raced: the other one won. Return its job instead of reporting a failure.
    const { data: winner } = await admin
      .from("command_execution_jobs")
      .select("id,status,workflow_url,created_at")
      .eq("user_id", input.userId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (winner) return { job: winner, reused: true, runner: null };
  }

  if (insertError || !job) {
    console.error("[command-execution:create]", insertError?.message ?? "No row returned");
    throw new CommandExecutionError(insertError?.code === "23505"
      ? "A command task is already active. Run migrations/021_command_runner_v3.sql to allow several at once."
      : "Could not queue the command task.", insertError?.code === "23505" ? 429 : 503);
  }

  if (approval && !(await consumeApproval(admin, input.userId, approval.id))) {
    await failJob(admin, id, "This confirmation was already used.");
    throw new CommandExecutionError("This confirmation was already used. Nothing was run.", 409, "approval_used");
  }

  if (tasks.includes("browse")) {
    const ready = live && await createBrowserSession(admin, { jobId: id, userId: input.userId, goal: browseGoal, startUrl: String(input.browseUrl) });
    if (!ready) {
      const message = "The live browser is not set up yet: run migrations/027_browser_sessions.sql and migrations/030_browser_control.sql in the Supabase SQL editor, then try again.";
      await failJob(admin, id, message);
      throw new CommandExecutionError(message, 503);
    }
  }

  const inputs: Record<string, string> = { job_id: id, tasks: tasks.join(",") };
  if (hostMode) inputs.target_repo = target;
  if (targetRef) inputs.target_ref = targetRef;
  if (useTargetToken) inputs.use_target_token = "true";
  if (command) inputs.command = command;
  // The workflow has no spare input slot: the screenshot paths travel in the "command" input when no custom
  // command is part of this run (the runner and the workflow validation know this).
  else if (tasks.includes("screenshot") && screenshotPaths.length > 0) inputs.command = screenshotPaths.join("\n");
  if (pushBranch) {
    inputs.push_branch = pushBranch;
    inputs.push_message = pushMessage || "KYVORIX: apply confirmed changes";
  }
  if (live) {
    inputs.callback_url = `${getPublicSiteUrl()}/api/command-execution/callback`;
    inputs.callback_token = callbackToken;
  }

  const dispatchOnce = () => githubRequest(
    `https://api.github.com/repos/${host}/actions/workflows/${RUNNER_WORKFLOW_FILE}/dispatches`,
    hostToken,
    { method: "POST", body: JSON.stringify({ ref: hostDefaultBranch, inputs }) },
  );
  let dispatch = await dispatchOnce();
  // A just-installed workflow can take a moment before GitHub accepts dispatches (404/422).
  // GitHub answers 204, or 200 with run details on newer API versions; both mean "accepted".
  const dispatchAccepted = (response: Response) => response.status === 204 || response.status === 200 || response.status === 201;
  if (!dispatchAccepted(dispatch.response) && (runner.installed || runner.upgraded)) {
    const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    for (let attempt = 1; attempt <= 4 && !dispatchAccepted(dispatch.response); attempt += 1) {
      await sleep(2_000 * attempt);
      dispatch = await dispatchOnce();
    }
  }

  if (!dispatchAccepted(dispatch.response)) {
    const status = dispatch.response.status;
    const message = status === 403
      ? "The connected GitHub App needs Actions: write permission on the runner repository to start the isolated runner."
      : `GitHub rejected the runner dispatch (HTTP ${status}).`;
    await failJob(admin, id, message);
    throw new CommandExecutionError(message, 503, status === 403 ? "runner_permission" : undefined);
  }

  return {
    job,
    reused: false,
    runner: {
      live,
      host,
      target,
      mode: hostMode ? ("host" as const) : ("in-repo" as const),
      installed: runner.installed,
      upgraded: runner.upgraded,
      enabled: runner.enabled,
    },
  };
}
