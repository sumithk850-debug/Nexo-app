import "server-only";

import { githubApiHeaders } from "@/lib/githubApp.server";
import { RUNNER_WORKFLOW_TEMPLATE, RUNNER_WORKFLOW_VERSION } from "@/lib/runnerWorkflowTemplate";
import { withKyvorixCoAuthor } from "./commitAttribution";

export const RUNNER_WORKFLOW_PATH = ".github/workflows/kyvorix-environment-runner.yml";
export const RUNNER_WORKFLOW_FILE = "kyvorix-environment-runner.yml";

export async function githubRequest(url: string, token: string, init?: RequestInit) {
  const response = await fetch(url, {
    ...init,
    headers: githubApiHeaders(token, Boolean(init?.body)),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

export type EnsureRunnerResult =
  | { ok: true; installed: boolean; upgraded: boolean; enabled: boolean; version: number }
  | {
      ok: false;
      code: "runner_permission" | "runner_pull_request_required" | "runner_unavailable";
      message: string;
      pullRequestUrl?: string;
    };

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function normalizeWorkflowText(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\s+$/, "");
}

/** True only when the installed workflow is byte-for-byte (modulo line endings) the one KYVORIX ships. */
export function runnerWorkflowMatchesTemplate(installed: string): boolean {
  return normalizeWorkflowText(installed) === normalizeWorkflowText(RUNNER_WORKFLOW_TEMPLATE);
}

export function parseRunnerWorkflowVersion(content: string): number {
  const match = content.match(/^# kyvorix-runner-version:\s*(\d+)\s*$/m);
  return match ? Number(match[1]) : 1;
}

function permissionMessage(repo: string): string {
  return `KYVORIX could not install its runner workflow in ${repo} because the GitHub connection is not allowed to write workflow files there. Give the GitHub App "Contents: Read and write", "Workflows: Read and write" and "Actions: Read and write" on this repository, or add ${RUNNER_WORKFLOW_PATH} manually, then try again.`;
}

/**
 * Opens a pull request that installs the workflow. Used only when the default
 * branch refuses a direct commit (for example because it is protected). KYVORIX
 * never merges it.
 */
async function openInstallPullRequest(input: { repo: string; token: string; defaultBranch: string; existingSha: string | null }) {
  const { repo, token, defaultBranch, existingSha } = input;
  const base = `https://api.github.com/repos/${repo}`;
  const ref = await githubRequest(`${base}/git/ref/heads/${encodeURIComponent(defaultBranch)}`, token);
  const baseSha = ref.payload?.object?.sha;
  if (!ref.response.ok || typeof baseSha !== "string") return null;

  const branch = `kyvorix/environment-runner-${Date.now().toString(36)}`;
  const created = await githubRequest(`${base}/git/refs`, token, {
    method: "POST",
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: baseSha }),
  });
  if (created.response.status !== 201) return null;

  const committed = await githubRequest(`${base}/contents/${RUNNER_WORKFLOW_PATH}`, token, {
    method: "PUT",
    body: JSON.stringify({
      message: withKyvorixCoAuthor("Install KYVORIX environment runner"),
      content: Buffer.from(RUNNER_WORKFLOW_TEMPLATE, "utf8").toString("base64"),
      branch,
      ...(existingSha ? { sha: existingSha } : {}),
    }),
  });
  if (!committed.response.ok) return null;

  const pull = await githubRequest(`${base}/pulls`, token, {
    method: "POST",
    body: JSON.stringify({
      title: "Install KYVORIX environment runner",
      head: branch,
      base: defaultBranch,
      body: "Adds the manually triggered KYVORIX environment runner workflow. It only runs when KYVORIX dispatches it, uses a read-only token, and never pushes, merges or deploys. KYVORIX will not merge this pull request.",
    }),
  });
  const url = pull.payload?.html_url;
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
export async function ensureRunnerWorkflow(input: {
  repo: string;
  token: string;
  defaultBranch: string;
  /** Lowest workflow version the request can run on (2 when target inputs are used). */
  minimumVersion: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<EnsureRunnerResult> {
  const { repo, token, defaultBranch, minimumVersion } = input;
  const sleep = input.sleep ?? defaultSleep;
  const base = `https://api.github.com/repos/${repo}`;

  const existing = await githubRequest(`${base}/contents/${RUNNER_WORKFLOW_PATH}?ref=${encodeURIComponent(defaultBranch)}`, token);
  let version = 0;
  let sha: string | null = null;
  // The version comment alone proves nothing: anyone who can write to the runner repository could keep it and
  // change what the workflow does with the repository token. The whole file must match what KYVORIX ships.
  let tampered = false;
  if (existing.response.ok && typeof existing.payload?.content === "string") {
    sha = typeof existing.payload.sha === "string" ? existing.payload.sha : null;
    const installedText = Buffer.from(existing.payload.content.replace(/\s/g, ""), "base64").toString("utf8");
    version = parseRunnerWorkflowVersion(installedText);
    tampered = !runnerWorkflowMatchesTemplate(installedText);
  } else if (existing.response.status !== 404) {
    const status = existing.response.status;
    return status === 401 || status === 403
      ? { ok: false, code: "runner_permission", message: permissionMessage(repo) }
      : { ok: false, code: "runner_unavailable", message: `GitHub could not read the runner workflow in ${repo} (HTTP ${status}). Try again in a moment.` };
  }

  let installed = false;
  let upgraded = false;
  if (version < RUNNER_WORKFLOW_VERSION || tampered) {
    const mustWrite = version < minimumVersion || tampered;
    const written = await githubRequest(`${base}/contents/${RUNNER_WORKFLOW_PATH}`, token, {
      method: "PUT",
      body: JSON.stringify({
        message: withKyvorixCoAuthor(version === 0 ? "Install KYVORIX environment runner" : "Update KYVORIX environment runner"),
        content: Buffer.from(RUNNER_WORKFLOW_TEMPLATE, "utf8").toString("base64"),
        branch: defaultBranch,
        ...(sha ? { sha } : {}),
      }),
    });
    if (written.response.status === 200 || written.response.status === 201) {
      installed = version === 0;
      upgraded = version > 0;
      tampered = false;
      version = RUNNER_WORKFLOW_VERSION;
    } else if (mustWrite) {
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
    if (attempt > 0) await sleep(1_500 * attempt);
    const workflow = await githubRequest(`${base}/actions/workflows/${RUNNER_WORKFLOW_FILE}`, token);
    if (!workflow.response.ok) continue;
    if (workflow.payload?.state !== "active") {
      const enable = await githubRequest(`${base}/actions/workflows/${RUNNER_WORKFLOW_FILE}/enable`, token, { method: "PUT" });
      enabled = enable.response.status === 204;
    }
    break;
  }

  return { ok: true, installed, upgraded, enabled, version };
}
