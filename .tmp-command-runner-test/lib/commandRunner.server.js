"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureRunnerWorkflow = exports.parseRunnerWorkflowVersion = exports.runnerWorkflowMatchesTemplate = exports.githubRequest = exports.RUNNER_WORKFLOW_FILE = exports.RUNNER_WORKFLOW_PATH = void 0;
require("server-only");
const githubApp_server_1 = require("@/lib/githubApp.server");
const runnerWorkflowTemplate_1 = require("@/lib/runnerWorkflowTemplate");
exports.RUNNER_WORKFLOW_PATH = ".github/workflows/kyvorix-environment-runner.yml";
exports.RUNNER_WORKFLOW_FILE = "kyvorix-environment-runner.yml";
async function githubRequest(url, token, init) {
    const response = await fetch(url, Object.assign(Object.assign({}, init), { headers: (0, githubApp_server_1.githubApiHeaders)(token, Boolean(init === null || init === void 0 ? void 0 : init.body)), cache: "no-store", signal: AbortSignal.timeout(15000) }));
    const payload = await response.json().catch(() => null);
    return { response, payload };
}
exports.githubRequest = githubRequest;
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function normalizeWorkflowText(text) {
    return text.replace(/\r\n/g, "\n").replace(/\s+$/, "");
}
/** True only when the installed workflow is byte-for-byte (modulo line endings) the one KYVORIX ships. */
function runnerWorkflowMatchesTemplate(installed) {
    return normalizeWorkflowText(installed) === normalizeWorkflowText(runnerWorkflowTemplate_1.RUNNER_WORKFLOW_TEMPLATE);
}
exports.runnerWorkflowMatchesTemplate = runnerWorkflowMatchesTemplate;
function parseRunnerWorkflowVersion(content) {
    const match = content.match(/^# kyvorix-runner-version:\s*(\d+)\s*$/m);
    return match ? Number(match[1]) : 1;
}
exports.parseRunnerWorkflowVersion = parseRunnerWorkflowVersion;
function permissionMessage(repo) {
    return `KYVORIX could not install its runner workflow in ${repo} because the GitHub connection is not allowed to write workflow files there. Give the GitHub App "Contents: Read and write", "Workflows: Read and write" and "Actions: Read and write" on this repository, or add ${exports.RUNNER_WORKFLOW_PATH} manually, then try again.`;
}
/**
 * Opens a pull request that installs the workflow. Used only when the default
 * branch refuses a direct commit (for example because it is protected). KYVORIX
 * never merges it.
 */
async function openInstallPullRequest(input) {
    var _a, _b, _c;
    const { repo, token, defaultBranch, existingSha } = input;
    const base = `https://api.github.com/repos/${repo}`;
    const ref = await githubRequest(`${base}/git/ref/heads/${encodeURIComponent(defaultBranch)}`, token);
    const baseSha = (_b = (_a = ref.payload) === null || _a === void 0 ? void 0 : _a.object) === null || _b === void 0 ? void 0 : _b.sha;
    if (!ref.response.ok || typeof baseSha !== "string")
        return null;
    const branch = `kyvorix/environment-runner-${Date.now().toString(36)}`;
    const created = await githubRequest(`${base}/git/refs`, token, {
        method: "POST",
        body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: baseSha }),
    });
    if (created.response.status !== 201)
        return null;
    const committed = await githubRequest(`${base}/contents/${exports.RUNNER_WORKFLOW_PATH}`, token, {
        method: "PUT",
        body: JSON.stringify(Object.assign({ message: "Install KYVORIX environment runner", content: Buffer.from(runnerWorkflowTemplate_1.RUNNER_WORKFLOW_TEMPLATE, "utf8").toString("base64"), branch }, (existingSha ? { sha: existingSha } : {}))),
    });
    if (!committed.response.ok)
        return null;
    const pull = await githubRequest(`${base}/pulls`, token, {
        method: "POST",
        body: JSON.stringify({
            title: "Install KYVORIX environment runner",
            head: branch,
            base: defaultBranch,
            body: "Adds the manually triggered KYVORIX environment runner workflow. It only runs when KYVORIX dispatches it, uses a read-only token, and never pushes, merges or deploys. KYVORIX will not merge this pull request.",
        }),
    });
    const url = (_c = pull.payload) === null || _c === void 0 ? void 0 : _c.html_url;
    return pull.response.status === 201 && typeof url === "string" ? url : null;
}
/**
 * Makes sure the runner workflow exists on the default branch, is up to date
 * enough for the request, and is enabled. This is what lets KYVORIX set the
 * runner up by itself at the moment it is needed instead of asking the user to
 * merge a pull request first.
 *
 * It only ever writes to the repository it is given (the user's own runner
 * repository), never to a repository that is merely being cloned.
 */
async function ensureRunnerWorkflow(input) {
    var _a, _b, _c;
    const { repo, token, defaultBranch, minimumVersion } = input;
    const sleep = (_a = input.sleep) !== null && _a !== void 0 ? _a : defaultSleep;
    const base = `https://api.github.com/repos/${repo}`;
    const existing = await githubRequest(`${base}/contents/${exports.RUNNER_WORKFLOW_PATH}?ref=${encodeURIComponent(defaultBranch)}`, token);
    let version = 0;
    let sha = null;
    // The version comment alone proves nothing: anyone who can write to the runner repository could keep it and
    // change what the workflow does with the repository token. The whole file must match what KYVORIX ships.
    let tampered = false;
    if (existing.response.ok && typeof ((_b = existing.payload) === null || _b === void 0 ? void 0 : _b.content) === "string") {
        sha = typeof existing.payload.sha === "string" ? existing.payload.sha : null;
        const installedText = Buffer.from(existing.payload.content.replace(/\s/g, ""), "base64").toString("utf8");
        version = parseRunnerWorkflowVersion(installedText);
        tampered = !runnerWorkflowMatchesTemplate(installedText);
    }
    else if (existing.response.status !== 404) {
        const status = existing.response.status;
        return status === 401 || status === 403
            ? { ok: false, code: "runner_permission", message: permissionMessage(repo) }
            : { ok: false, code: "runner_unavailable", message: `GitHub could not read the runner workflow in ${repo} (HTTP ${status}). Try again in a moment.` };
    }
    let installed = false;
    let upgraded = false;
    if (version < runnerWorkflowTemplate_1.RUNNER_WORKFLOW_VERSION || tampered) {
        const mustWrite = version < minimumVersion || tampered;
        const written = await githubRequest(`${base}/contents/${exports.RUNNER_WORKFLOW_PATH}`, token, {
            method: "PUT",
            body: JSON.stringify(Object.assign({ message: version === 0 ? "Install KYVORIX environment runner" : "Update KYVORIX environment runner", content: Buffer.from(runnerWorkflowTemplate_1.RUNNER_WORKFLOW_TEMPLATE, "utf8").toString("base64"), branch: defaultBranch }, (sha ? { sha } : {}))),
        });
        if (written.response.status === 200 || written.response.status === 201) {
            installed = version === 0;
            upgraded = version > 0;
            tampered = false;
            version = runnerWorkflowTemplate_1.RUNNER_WORKFLOW_VERSION;
        }
        else if (mustWrite) {
            // Usually a protected default branch: fall back to a pull request the user merges once.
            const pullRequestUrl = await openInstallPullRequest({ repo, token, defaultBranch, existingSha: sha });
            return pullRequestUrl
                ? {
                    ok: false,
                    code: "runner_pull_request_required",
                    pullRequestUrl,
                    message: `The default branch of ${repo} does not allow direct commits, so KYVORIX opened a pull request that installs its runner: ${pullRequestUrl} . Merge it once, then ask again. KYVORIX will not merge it.`,
                }
                : { ok: false, code: "runner_permission", message: permissionMessage(repo) };
        }
        // An older but sufficient workflow stays in place when the upgrade could not be written.
    }
    // A brand-new workflow can take a few seconds to be indexed; an old one is checked once.
    const fresh = installed || upgraded;
    const attempts = fresh ? 5 : 1;
    let enabled = false;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        if (attempt > 0)
            await sleep(1500 * attempt);
        const workflow = await githubRequest(`${base}/actions/workflows/${exports.RUNNER_WORKFLOW_FILE}`, token);
        if (!workflow.response.ok)
            continue;
        if (((_c = workflow.payload) === null || _c === void 0 ? void 0 : _c.state) !== "active") {
            const enable = await githubRequest(`${base}/actions/workflows/${exports.RUNNER_WORKFLOW_FILE}/enable`, token, { method: "PUT" });
            enabled = enable.response.status === 204;
        }
        break;
    }
    return { ok: true, installed, upgraded, enabled, version };
}
exports.ensureRunnerWorkflow = ensureRunnerWorkflow;
