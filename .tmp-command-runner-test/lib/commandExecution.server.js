"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.queueCommandExecutionForUser = exports.normalizeTargetRef = exports.CommandExecutionError = exports.TARGET_TOKEN_SECRET_NAME = void 0;
require("server-only");
const node_crypto_1 = require("node:crypto");
const supabaseAdmin_server_1 = require("@/lib/supabaseAdmin.server");
const githubApp_server_1 = require("@/lib/githubApp.server");
const commandExecutionPolicy_1 = require("@/lib/commandExecutionPolicy");
const commandExecutionError_1 = require("@/lib/commandExecutionError");
Object.defineProperty(exports, "CommandExecutionError", { enumerable: true, get: function () { return commandExecutionError_1.CommandExecutionError; } });
const commandApprovalStore_server_1 = require("@/lib/commandApprovalStore.server");
const siteUrl_server_1 = require("@/lib/siteUrl.server");
const runnerWorkflowTemplate_1 = require("@/lib/runnerWorkflowTemplate");
const commandRunner_server_1 = require("@/lib/commandRunner.server");
const githubRepoTokens_server_1 = require("@/lib/githubRepoTokens.server");
const githubSecrets_server_1 = require("@/lib/githubSecrets.server");
const commandStatus_server_1 = require("@/lib/commandStatus.server");
exports.TARGET_TOKEN_SECRET_NAME = "KYVORIX_TARGET_TOKEN";
function normalizeTargetRef(value) {
    if (value === undefined || value === null || value === "")
        return "";
    if (typeof value !== "string")
        throw new commandExecutionError_1.CommandExecutionError("The branch or tag name is not valid.", 400);
    const ref = value.trim();
    if (!ref)
        return "";
    if (!/^[A-Za-z0-9_./-]{1,200}$/.test(ref) || ref.includes("..") || ref.startsWith("-") || ref.startsWith("/")) {
        throw new commandExecutionError_1.CommandExecutionError("The branch or tag name is not valid.", 400);
    }
    return ref;
}
exports.normalizeTargetRef = normalizeTargetRef;
function canWrite(payload, assumeWhenMissing) {
    const permissions = payload.permissions;
    if (!permissions || typeof permissions !== "object")
        return assumeWhenMissing;
    return permissions.push === true || permissions.admin === true || permissions.maintain === true;
}
/**
 * Finds a credential that can read `repo`: the GitHub App installation first,
 * then the user's OAuth grant. Returns the last HTTP status when nothing works.
 */
async function readWithConnection(repo, connection) {
    var _a, _b;
    const primary = await (0, githubApp_server_1.resolveGithubConnectionCredential)({
        installationId: connection.installation_id == null ? null : String(connection.installation_id),
        encryptedOAuthToken: connection.access_token,
    });
    if (!primary)
        return { ok: false, status: 0, noCredential: true };
    let result = await (0, commandRunner_server_1.githubRequest)(`https://api.github.com/repos/${repo}`, primary.token);
    if (result.response.ok) {
        return { ok: true, access: { token: primary.token, payload: (_a = result.payload) !== null && _a !== void 0 ? _a : {}, source: "connection" }, appOnly: !connection.access_token };
    }
    let status = result.response.status;
    // An App installation token may be limited to a subset of repositories: retry with the OAuth grant.
    if (connection.access_token) {
        const oauth = await (0, githubApp_server_1.resolveGithubConnectionCredential)({ encryptedOAuthToken: connection.access_token });
        if (oauth && oauth.token !== primary.token) {
            result = await (0, commandRunner_server_1.githubRequest)(`https://api.github.com/repos/${repo}`, oauth.token);
            if (result.response.ok) {
                return { ok: true, access: { token: oauth.token, payload: (_b = result.payload) !== null && _b !== void 0 ? _b : {}, source: "connection" }, appOnly: false };
            }
            status = result.response.status;
        }
    }
    return { ok: false, status };
}
async function failJob(admin, id, message) {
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
async function queueCommandExecutionForUser(input) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j;
    let tasks = (0, commandExecutionPolicy_1.normalizeCommandTasks)(input.tasks);
    if (!tasks && !input.approvalId) {
        throw new commandExecutionError_1.CommandExecutionError("Choose one or more valid task IDs (clone, install, build, lint, test, inspect, git-status, diff-check, screenshot, command, push).", 400);
    }
    let targetRef = normalizeTargetRef(input.ref);
    let command = (0, commandExecutionPolicy_1.normalizeCommandText)(input.command);
    let pushBranch = (0, commandExecutionPolicy_1.normalizePushBranch)(input.pushBranch);
    let pushMessage = (0, commandExecutionPolicy_1.normalizePushMessage)(input.pushMessage);
    if (command === null)
        throw new commandExecutionError_1.CommandExecutionError("The command is empty, too long (maximum 4000 characters) or contains invalid characters.", 400);
    if (pushBranch === null)
        throw new commandExecutionError_1.CommandExecutionError("The branch name is not valid.", 400);
    const screenshotPaths = (0, commandExecutionPolicy_1.normalizeScreenshotPaths)(input.screenshotPaths);
    if (screenshotPaths === null)
        throw new commandExecutionError_1.CommandExecutionError("screenshot_paths must be at most 3 same-site paths such as /, /login or /pricing.", 400);
    let repositoryInput = input.repository;
    let approval = null;
    const admin = (0, supabaseAdmin_server_1.getSupabaseAdmin)();
    const { data: settings, error: settingsError } = await admin
        .from("user_settings")
        .select("environment_access_enabled")
        .eq("user_id", input.userId)
        .maybeSingle();
    if (settingsError) {
        console.error("[command-execution:settings]", settingsError.message);
        throw new commandExecutionError_1.CommandExecutionError("Could not verify Environment Access. Command execution is blocked.", 503);
    }
    if ((settings === null || settings === void 0 ? void 0 : settings.environment_access_enabled) !== true) {
        throw new commandExecutionError_1.CommandExecutionError(commandExecutionPolicy_1.ENVIRONMENT_ACCESS_DISABLED_MESSAGE, 403, "environment_access_disabled");
    }
    const { data: connection, error: connectionError } = await admin
        .from("github_connections")
        .select("access_token, installation_id, selected_repo")
        .eq("user_id", input.userId)
        .maybeSingle();
    if (connectionError)
        throw new commandExecutionError_1.CommandExecutionError("Could not read the connected GitHub account.", 503);
    if (!connection) {
        throw new commandExecutionError_1.CommandExecutionError("Connect GitHub before running development tasks.", 409, "github_not_connected");
    }
    // A confirmed request replaces whatever the model passes now: the server runs exactly what the
    // user was shown, never a command the model wrote after the user said yes.
    if (input.approvalId !== undefined && input.approvalId !== null && input.approvalId !== "") {
        approval = await (0, commandApprovalStore_server_1.loadApprovedRequest)(admin, {
            userId: input.userId,
            approvalId: String(input.approvalId),
            userMessage: input.userMessage,
            turnStartedAt: input.turnStartedAt,
        });
        tasks = (0, commandExecutionPolicy_1.normalizeCommandTasks)(approval.tasks);
        targetRef = (_a = approval.target_ref) !== null && _a !== void 0 ? _a : "";
        command = (_b = approval.command) !== null && _b !== void 0 ? _b : "";
        pushBranch = (_c = approval.push_branch) !== null && _c !== void 0 ? _c : "";
        pushMessage = (_d = approval.push_message) !== null && _d !== void 0 ? _d : "";
        repositoryInput = approval.repo_full_name;
    }
    if (!tasks)
        throw new commandExecutionError_1.CommandExecutionError("Choose one or more valid task IDs.", 400);
    const shapeError = (0, commandExecutionPolicy_1.validateTaskShape)(tasks, command, pushBranch);
    if (shapeError)
        throw new commandExecutionError_1.CommandExecutionError(shapeError, 400);
    const requested = repositoryInput !== null && repositoryInput !== void 0 ? repositoryInput : connection.selected_repo;
    const target = (0, commandExecutionPolicy_1.normalizeRepositoryFullName)(requested);
    if (!requested) {
        throw new commandExecutionError_1.CommandExecutionError("Connect GitHub and select a repository (or name one as owner/repository) before running development tasks.", 409, "repository_required");
    }
    if (!target)
        throw new commandExecutionError_1.CommandExecutionError("Choose a valid GitHub repository in owner/repository format.", 400);
    // ---- Who can read the target? ------------------------------------------------
    const viaConnection = await readWithConnection(target, connection);
    if (!viaConnection.ok && viaConnection.status === 0) {
        throw new commandExecutionError_1.CommandExecutionError("Reconnect GitHub to authorize repository access.", 409, "github_reconnect");
    }
    let access = viaConnection.ok ? viaConnection.access : null;
    let connectionStatus = viaConnection.ok ? 200 : viaConnection.status;
    if (!access) {
        const stored = await (0, githubRepoTokens_server_1.getRepoToken)(input.userId, target);
        if (stored) {
            const check = await (0, commandRunner_server_1.githubRequest)(`https://api.github.com/repos/${target}`, stored.token);
            if (check.response.ok)
                access = { token: stored.token, payload: (_e = check.payload) !== null && _e !== void 0 ? _e : {}, source: "stored-token" };
            else
                connectionStatus = check.response.status;
        }
    }
    if (!access) {
        if (connectionStatus === 404 || connectionStatus === 403 || connectionStatus === 401) {
            throw new commandExecutionError_1.CommandExecutionError(`KYVORIX cannot read ${target} with the connected GitHub account. If it is private, a short-lived read-only token for this one repository is needed. Use the secure token panel; never paste the token in chat.`, 403, "token_required", { repository: target });
        }
        throw new commandExecutionError_1.CommandExecutionError(`GitHub could not verify repository access (HTTP ${connectionStatus}).`, 503);
    }
    const targetDefaultBranch = typeof access.payload.default_branch === "string" ? access.payload.default_branch : "";
    if (!targetDefaultBranch)
        throw new commandExecutionError_1.CommandExecutionError("GitHub did not return a default branch for this repository.", 409);
    const targetIsPrivate = access.payload.private === true;
    // A branch, tag or commit that does not exist would only fail later inside the GitHub run with a cryptic git
    // error. Check it first and tell the user (and the model) what is available.
    if (targetRef) {
        const refCheck = await (0, commandRunner_server_1.githubRequest)(`https://api.github.com/repos/${target}/commits/${targetRef.split("/").map(encodeURIComponent).join("/")}`, access.token);
        if (refCheck.response.status === 404 || refCheck.response.status === 422) {
            throw new commandExecutionError_1.CommandExecutionError(`The branch, tag or commit "${targetRef}" was not found in ${target}. Its default branch is "${targetDefaultBranch}". Use that name (or leave the branch empty) and try again.`, 404, "ref_not_found", { repository: target });
        }
    }
    // ---- Where does the runner live? ---------------------------------------------
    const writable = access.source === "connection" && canWrite(access.payload, !viaConnection.ok ? false : viaConnection.appOnly);
    let host;
    let hostToken;
    let hostDefaultBranch;
    let hostMode = false;
    if (writable) {
        host = target;
        hostToken = access.token;
        hostDefaultBranch = targetDefaultBranch;
    }
    else {
        hostMode = true;
        const selected = (0, commandExecutionPolicy_1.normalizeRepositoryFullName)(connection.selected_repo);
        if (!selected) {
            throw new commandExecutionError_1.CommandExecutionError(`You can only read ${target}, so KYVORIX needs one of your own repositories to host the runner. Select a repository you can write to in the GitHub settings, then try again.`, 409, "host_repository_required");
        }
        if (selected.toLowerCase() === target.toLowerCase()) {
            throw new commandExecutionError_1.CommandExecutionError(`The connected GitHub account can only read ${target}, so KYVORIX cannot install its runner there. Select a repository you can write to in the GitHub settings, then try again.`, 403, "runner_permission");
        }
        const hostRead = await readWithConnection(selected, connection);
        if (!hostRead.ok) {
            throw new commandExecutionError_1.CommandExecutionError(`KYVORIX cannot reach your runner repository ${selected}. Check the GitHub connection and try again.`, 403, "runner_permission");
        }
        if (!canWrite(hostRead.access.payload, hostRead.appOnly)) {
            throw new commandExecutionError_1.CommandExecutionError(`The connected GitHub account cannot write to ${selected}, which KYVORIX needs for its runner. Select a repository you own or can write to, then try again.`, 403, "runner_permission");
        }
        host = selected;
        hostToken = hostRead.access.token;
        hostDefaultBranch = typeof hostRead.access.payload.default_branch === "string" ? hostRead.access.payload.default_branch : "";
        if (!hostDefaultBranch)
            throw new commandExecutionError_1.CommandExecutionError("GitHub did not return a default branch for the runner repository.", 409);
    }
    const useTargetToken = hostMode && (access.source === "stored-token" || targetIsPrivate);
    if (hostMode && targetIsPrivate && access.source !== "stored-token") {
        // The runner repository's own token cannot read some other private repository.
        throw new commandExecutionError_1.CommandExecutionError(`${target} is private and you only have read access, so the isolated runner needs a short-lived read-only token for it. Use the secure token panel; never paste the token in chat.`, 403, "token_required", { repository: target });
    }
    if (pushBranch && hostMode) {
        throw new commandExecutionError_1.CommandExecutionError(`A push needs write access to ${target}, and the connected GitHub account can only read it. Nothing was run.`, 403, "push_needs_write");
    }
    // ---- Permission in the chat (custom command / push) -----------------------------------
    if ((0, commandExecutionPolicy_1.requiresChatApproval)(tasks) && !approval) {
        const lines = [
            `Repository: ${target}${targetRef ? ` (branch/tag: ${targetRef})` : ""}`,
            `Where it runs: an isolated GitHub Actions runner${hostMode ? ` hosted in ${host}` : ""}; no secrets are available to the command.`,
            tasks.filter((task) => task !== "command" && task !== "push").length ? `Built-in tasks first: ${tasks.filter((task) => task !== "command" && task !== "push").join(", ")}` : "",
            command ? `Command:\n${command}` : "",
            pushBranch ? `Then push every resulting change to branch "${pushBranch}" of ${target} with the commit message "${pushMessage || "KYVORIX: apply confirmed changes"}". ${pushBranch === targetDefaultBranch ? "WARNING: this is the default branch." : ""}`.trim() : "",
        ].filter(Boolean);
        const summary = lines.join("\n");
        const approvalId = await (0, commandApprovalStore_server_1.createApprovalRequest)(admin, { userId: input.userId, repo: target, targetRef, tasks, command, pushBranch, pushMessage, summary });
        throw new commandExecutionError_1.CommandExecutionError("The user must give permission in the chat before this runs. Show them the summary and ask plainly whether they give permission. After a clear yes, call this tool again with only the approval_id.", 409, "approval_required", { approvalId, summary });
    }
    // ---- Idempotency / limits ----------------------------------------------------
    const idempotencyKey = ((_f = input.idempotencyKey) === null || _f === void 0 ? void 0 : _f.trim()) || null;
    if (idempotencyKey && !/^[A-Za-z0-9:_-]{8,120}$/.test(idempotencyKey)) {
        throw new commandExecutionError_1.CommandExecutionError("Invalid task request identifier.", 400);
    }
    if (idempotencyKey) {
        const { data: existing, error } = await admin
            .from("command_execution_jobs")
            .select("id,status,workflow_url,created_at")
            .eq("user_id", input.userId)
            .eq("idempotency_key", idempotencyKey)
            .maybeSingle();
        if (error)
            throw new commandExecutionError_1.CommandExecutionError("Could not safely verify the previous task request.", 503);
        if (existing && (existing.status === "failed" || existing.status === "cancelled")) {
            // A request that never ran (rejected dispatch, cancelled) may be retried: free its key instead of replaying the failure.
            await admin.from("command_execution_jobs").update({ idempotency_key: null }).eq("id", existing.id).eq("user_id", input.userId);
        }
        else if (existing) {
            return { job: existing, reused: true, runner: null };
        }
    }
    // Jobs that already finished on GitHub must not keep occupying a slot just because nobody opened the
    // status page: bring every active job up to date before counting.
    try {
        const { data: active } = await (0, commandStatus_server_1.queryCommandJobs)((columns) => admin
            .from("command_execution_jobs")
            .select(columns)
            .eq("user_id", input.userId)
            .in("status", ["queued", "running"])
            .limit(10));
        await Promise.all((active !== null && active !== void 0 ? active : []).slice(0, 10).map((activeJob) => (0, commandStatus_server_1.refreshCommandJobFromGithub)(input.userId, activeJob)));
    }
    catch (error) {
        console.warn("[command-execution:refresh-active]", error instanceof Error ? error.message : "unknown");
    }
    const { count, error: countError } = await admin
        .from("command_execution_jobs")
        .select("id", { count: "exact", head: true })
        .eq("user_id", input.userId)
        .in("status", ["queued", "running"]);
    if (countError)
        throw new commandExecutionError_1.CommandExecutionError("Could not check the active task limit.", 503);
    if ((count !== null && count !== void 0 ? count : 0) >= commandExecutionPolicy_1.COMMAND_EXECUTION_MAX_ACTIVE) {
        throw new commandExecutionError_1.CommandExecutionError(`${commandExecutionPolicy_1.COMMAND_EXECUTION_MAX_ACTIVE} command tasks are already active. Wait for one to finish before starting another.`, 429, "task_already_active");
    }
    // ---- Runner on demand --------------------------------------------------------
    // Every dispatch carries the live-output inputs, so the workflow must be the current version.
    const runner = await (0, commandRunner_server_1.ensureRunnerWorkflow)({
        repo: host,
        token: hostToken,
        defaultBranch: hostDefaultBranch,
        minimumVersion: runnerWorkflowTemplate_1.RUNNER_WORKFLOW_VERSION,
        sleep: input.sleep,
    });
    if (!runner.ok) {
        throw new commandExecutionError_1.CommandExecutionError(runner.message, runner.code === "runner_unavailable" ? 503 : 409, runner.code, runner.pullRequestUrl ? { pullRequestUrl: runner.pullRequestUrl } : undefined);
    }
    if (useTargetToken && access.source === "stored-token") {
        try {
            const stored = await (0, githubSecrets_server_1.putRepositorySecret)({ repo: host, name: exports.TARGET_TOKEN_SECRET_NAME, value: access.token, token: hostToken });
            if (!stored.ok) {
                throw new commandExecutionError_1.CommandExecutionError(`KYVORIX could not hand the repository token to the runner in ${host}. The GitHub connection needs "Secrets: Read and write" on that repository.`, 403, "runner_permission");
            }
        }
        catch (error) {
            if (error instanceof commandExecutionError_1.CommandExecutionError)
                throw error;
            console.error("[command-execution:secret]", error instanceof Error ? error.message : "unknown");
            throw new commandExecutionError_1.CommandExecutionError(`KYVORIX could not hand the repository token to the runner in ${host}.`, 503);
        }
    }
    // ---- Job row + dispatch ------------------------------------------------------
    const id = (0, node_crypto_1.randomUUID)();
    const baseTitle = (typeof input.title === "string" ? input.title.trim() : "") || "Development task";
    const title = (hostMode ? `${baseTitle} · ${target}` : baseTitle).slice(0, 120);
    // Live output: the runner reports back with a one-time token; only its hash is stored.
    const callbackToken = (0, node_crypto_1.randomBytes)(24).toString("base64url");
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
        .insert(Object.assign(Object.assign({}, jobRow), { callback_hash: (0, node_crypto_1.createHash)("sha256").update(callbackToken).digest("hex") }))
        .select(columns)
        .single();
    if (insertError && /callback_hash|column/i.test((_g = insertError.message) !== null && _g !== void 0 ? _g : "")) {
        // The v3 migration has not been run yet: queue without live output instead of failing.
        live = false;
        ({ data: job, error: insertError } = await admin.from("command_execution_jobs").insert(jobRow).select(columns).single());
    }
    if ((insertError === null || insertError === void 0 ? void 0 : insertError.code) === "23505" && idempotencyKey) {
        // Two identical requests raced: the other one won. Return its job instead of reporting a failure.
        const { data: winner } = await admin
            .from("command_execution_jobs")
            .select("id,status,workflow_url,created_at")
            .eq("user_id", input.userId)
            .eq("idempotency_key", idempotencyKey)
            .maybeSingle();
        if (winner)
            return { job: winner, reused: true, runner: null };
    }
    if (insertError || !job) {
        console.error("[command-execution:create]", (_h = insertError === null || insertError === void 0 ? void 0 : insertError.message) !== null && _h !== void 0 ? _h : "No row returned");
        throw new commandExecutionError_1.CommandExecutionError((insertError === null || insertError === void 0 ? void 0 : insertError.code) === "23505"
            ? "A command task is already active. Run migrations/021_command_runner_v3.sql to allow several at once."
            : "Could not queue the command task.", (insertError === null || insertError === void 0 ? void 0 : insertError.code) === "23505" ? 429 : 503);
    }
    if (approval && !(await (0, commandApprovalStore_server_1.consumeApproval)(admin, input.userId, approval.id))) {
        await failJob(admin, id, "This confirmation was already used.");
        throw new commandExecutionError_1.CommandExecutionError("This confirmation was already used. Nothing was run.", 409, "approval_used");
    }
    const inputs = { job_id: id, tasks: tasks.join(",") };
    if (hostMode)
        inputs.target_repo = target;
    if (targetRef)
        inputs.target_ref = targetRef;
    if (useTargetToken)
        inputs.use_target_token = "true";
    if (command)
        inputs.command = command;
    // The workflow has no spare input slot: the screenshot paths travel in the "command" input when no custom
    // command is part of this run (the runner and the workflow validation know this).
    else if (tasks.includes("screenshot") && screenshotPaths.length > 0)
        inputs.command = screenshotPaths.join("\n");
    if (pushBranch) {
        inputs.push_branch = pushBranch;
        inputs.push_message = pushMessage || "KYVORIX: apply confirmed changes";
    }
    if (live) {
        inputs.callback_url = `${(0, siteUrl_server_1.getPublicSiteUrl)()}/api/command-execution/callback`;
        inputs.callback_token = callbackToken;
    }
    const dispatchOnce = () => (0, commandRunner_server_1.githubRequest)(`https://api.github.com/repos/${host}/actions/workflows/${commandRunner_server_1.RUNNER_WORKFLOW_FILE}/dispatches`, hostToken, { method: "POST", body: JSON.stringify({ ref: hostDefaultBranch, inputs }) });
    let dispatch = await dispatchOnce();
    // A just-installed workflow can take a moment before GitHub accepts dispatches (404/422).
    // GitHub answers 204, or 200 with run details on newer API versions; both mean "accepted".
    const dispatchAccepted = (response) => response.status === 204 || response.status === 200 || response.status === 201;
    if (!dispatchAccepted(dispatch.response) && (runner.installed || runner.upgraded)) {
        const sleep = (_j = input.sleep) !== null && _j !== void 0 ? _j : ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
        for (let attempt = 1; attempt <= 4 && !dispatchAccepted(dispatch.response); attempt += 1) {
            await sleep(2000 * attempt);
            dispatch = await dispatchOnce();
        }
    }
    if (!dispatchAccepted(dispatch.response)) {
        const status = dispatch.response.status;
        const message = status === 403
            ? "The connected GitHub App needs Actions: write permission on the runner repository to start the isolated runner."
            : `GitHub rejected the runner dispatch (HTTP ${status}).`;
        await failJob(admin, id, message);
        throw new commandExecutionError_1.CommandExecutionError(message, 503, status === 403 ? "runner_permission" : undefined);
    }
    return {
        job,
        reused: false,
        runner: {
            live,
            host,
            target,
            mode: hostMode ? "host" : "in-repo",
            installed: runner.installed,
            upgraded: runner.upgraded,
            enabled: runner.enabled,
        },
    };
}
exports.queueCommandExecutionForUser = queueCommandExecutionForUser;
