"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.refreshCommandJobFromGithub = exports.isStaleUnmatchedJob = exports.COMMAND_QUEUE_LOST_AFTER_MS = exports.queryCommandJobs = exports.COMMAND_JOB_COLUMNS_LIVE = exports.COMMAND_JOB_COLUMNS = void 0;
require("server-only");
const supabaseAdmin_server_1 = require("@/lib/supabaseAdmin.server");
const githubApp_server_1 = require("@/lib/githubApp.server");
const commandExecutionPolicy_1 = require("@/lib/commandExecutionPolicy");
exports.COMMAND_JOB_COLUMNS = "id,title,repo_full_name,tasks,status,workflow_run_id,workflow_url,progress,last_error,created_at,started_at,deadline_at,completed_at";
/** Includes the live output; only exists after migrations/021_command_runner_v3.sql. */
exports.COMMAND_JOB_COLUMNS_LIVE = exports.COMMAND_JOB_COLUMNS + ",log_tail";
/** Runs a job query with the live-output column, falling back to the old columns when it does not exist yet. */
async function queryCommandJobs(run) {
    var _a;
    const live = await run(exports.COMMAND_JOB_COLUMNS_LIVE);
    if (live.error && /log_tail|column/i.test((_a = live.error.message) !== null && _a !== void 0 ? _a : ""))
        return run(exports.COMMAND_JOB_COLUMNS);
    return live;
}
exports.queryCommandJobs = queryCommandJobs;
async function githubJson(url, token) {
    const response = await fetch(url, {
        headers: (0, githubApp_server_1.githubApiHeaders)(token, false),
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
    });
    const payload = await response.json().catch(() => null);
    return { response, payload };
}
async function getGithubContext(userId, repoOverride) {
    const admin = (0, supabaseAdmin_server_1.getSupabaseAdmin)();
    const { data, error } = await admin
        .from("github_connections")
        .select("access_token, installation_id, selected_repo")
        .eq("user_id", userId)
        .maybeSingle();
    if (error)
        throw new Error("Could not read the connected GitHub account.");
    const repo = (0, commandExecutionPolicy_1.normalizeRepositoryFullName)(repoOverride);
    if (!repo)
        throw new Error("Invalid repository.");
    let credential = await (0, githubApp_server_1.resolveGithubConnectionCredential)({ installationId: data === null || data === void 0 ? void 0 : data.installation_id, encryptedOAuthToken: data === null || data === void 0 ? void 0 : data.access_token });
    if (!credential)
        throw new Error("Reconnect GitHub to authorize the command runner.");
    let access = await githubJson(`https://api.github.com/repos/${repo}`, credential.token);
    if (!access.response.ok && (data === null || data === void 0 ? void 0 : data.access_token)) {
        const oauth = await (0, githubApp_server_1.resolveGithubConnectionCredential)({ encryptedOAuthToken: data.access_token });
        if (oauth) {
            const oauthAccess = await githubJson(`https://api.github.com/repos/${repo}`, oauth.token);
            if (oauthAccess.response.ok) {
                credential = oauth;
                access = oauthAccess;
            }
        }
    }
    if (!access.response.ok)
        throw new Error("This repository is not accessible through your connected GitHub account or App installation.");
    return { token: credential.token, repo };
}
/** A dispatched job whose workflow run cannot be found after this long is treated as lost. */
exports.COMMAND_QUEUE_LOST_AFTER_MS = 15 * 60000;
function isStaleUnmatchedJob(createdAt, now = Date.now()) {
    const created = typeof createdAt === "string" ? Date.parse(createdAt) : NaN;
    return Number.isFinite(created) && now - created >= exports.COMMAND_QUEUE_LOST_AFTER_MS;
}
exports.isStaleUnmatchedJob = isStaleUnmatchedJob;
/**
 * Refreshes a queued/running job from GitHub Actions and persists the result.
 * Mutates and returns `job`. Never throws: a failed refresh leaves the stored row as is.
 */
async function refreshCommandJobFromGithub(userId, job) {
    var _a, _b, _c, _d, _e, _f;
    if (!["queued", "running"].includes(job.status))
        return job;
    const admin = (0, supabaseAdmin_server_1.getSupabaseAdmin)();
    const id = String(job.id);
    try {
        const github = await getGithubContext(userId, job.repo_full_name);
        let run = null;
        // Only a successful run-list answer may conclude that "no run exists": a 5xx/rate-limit says nothing.
        let runListOk = false;
        if (job.workflow_run_id) {
            const fetched = await githubJson(`https://api.github.com/repos/${github.repo}/actions/runs/${job.workflow_run_id}`, github.token);
            if (fetched.response.ok)
                run = fetched.payload;
        }
        else {
            const fetched = await githubJson(`https://api.github.com/repos/${github.repo}/actions/workflows/kyvorix-environment-runner.yml/runs?event=workflow_dispatch&per_page=100`, github.token);
            if (fetched.response.status === 403) {
                job.last_error = "GitHub status tracking requires Actions: read permission on this repository.";
                return job;
            }
            runListOk = fetched.response.ok;
            const runs = Array.isArray((_a = fetched.payload) === null || _a === void 0 ? void 0 : _a.workflow_runs) ? fetched.payload.workflow_runs : [];
            run = (_b = runs.find((item) => { var _a; return item.display_title === `KYVORIX Environment ${id}` || item.name === `KYVORIX Environment ${id}` || String((_a = item.display_title) !== null && _a !== void 0 ? _a : "").includes(id); })) !== null && _b !== void 0 ? _b : null;
        }
        if (run) {
            const jobsResponse = await githubJson(`https://api.github.com/repos/${github.repo}/actions/runs/${run.id}/jobs?per_page=100`, github.token);
            const jobs = Array.isArray((_c = jobsResponse.payload) === null || _c === void 0 ? void 0 : _c.jobs) ? jobsResponse.payload.jobs : [];
            const progress = jobs.flatMap((item) => (Array.isArray(item.steps) ? item.steps : []).map((step) => {
                var _a, _b, _c;
                return ({
                    name: String((_a = step.name) !== null && _a !== void 0 ? _a : "Runner step").slice(0, 120),
                    status: String((_b = step.status) !== null && _b !== void 0 ? _b : "queued"),
                    conclusion: (_c = step.conclusion) !== null && _c !== void 0 ? _c : null,
                });
            })).slice(0, 40);
            const startedAt = (_d = run.run_started_at) !== null && _d !== void 0 ? _d : job.started_at;
            const deadlineAt = startedAt ? (0, commandExecutionPolicy_1.getCommandDeadline)(startedAt).toISOString() : null;
            const timedOut = Boolean(deadlineAt && Date.now() >= Date.parse(deadlineAt) && run.status !== "completed");
            let nextStatus = job.status;
            if (timedOut)
                nextStatus = "timed_out";
            else if (run.status === "in_progress")
                nextStatus = "running";
            else if (run.status === "completed") {
                nextStatus = run.conclusion === "success" ? "completed"
                    : run.conclusion === "cancelled" ? "cancelled"
                        : run.conclusion === "timed_out" ? "timed_out"
                            : "failed";
            }
            // Once the runner reports its own steps live, GitHub's coarser step list must not overwrite them.
            const liveReported = typeof job.log_tail === "string" && job.log_tail.length > 0;
            // A run that failed before the orchestrator could report anything still gets a readable reason.
            const failedStep = progress.find((step) => step.conclusion === "failure");
            const failureNote = nextStatus === "failed" && !job.last_error
                ? {
                    last_error: failedStep
                        ? `The GitHub step "${failedStep.name}" failed${liveReported ? "" : " before KYVORIX could report any output"}. Open the GitHub run for the full log.`
                        : "The GitHub run failed. Open the GitHub run for the full log.",
                }
                : {};
            const update = Object.assign(Object.assign(Object.assign(Object.assign({}, failureNote), { status: nextStatus, workflow_run_id: run.id, workflow_url: (_e = run.html_url) !== null && _e !== void 0 ? _e : null }), (liveReported ? {} : { progress })), { started_at: startedAt !== null && startedAt !== void 0 ? startedAt : null, deadline_at: deadlineAt, completed_at: ["completed", "failed", "cancelled", "timed_out"].includes(nextStatus)
                    ? ((_f = run.updated_at) !== null && _f !== void 0 ? _f : new Date().toISOString()) : null, updated_at: new Date().toISOString() });
            await admin.from("command_execution_jobs").update(update).eq("id", id).eq("user_id", userId);
            Object.assign(job, update);
        }
        else if (runListOk && !job.workflow_run_id && job.status === "queued" && isStaleUnmatchedJob(job.created_at)) {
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
            if (!staleError)
                Object.assign(job, update);
        }
    }
    catch (error) {
        console.warn("[command-execution:poll]", error instanceof Error ? error.message : "Unknown status error");
    }
    return job;
}
exports.refreshCommandJobFromGithub = refreshCommandJobFromGithub;
