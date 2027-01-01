import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { githubApiHeaders, resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import { normalizeRepositoryFullName } from "@/lib/commandExecutionPolicy";
import { withKyvorixCoAuthor } from "@/lib/commitAttribution";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TEMPLATE_FILE = "templates/kyvorix-environment-runner.yml";
const TARGET_PATH = ".github/workflows/kyvorix-environment-runner.yml";

async function github(url: string, token: string, init?: RequestInit) {
  const response = await fetch(url, {
    ...init,
    headers: githubApiHeaders(token, Boolean(init?.body)),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

function failure(message: string, status: number, permissionRequired = false) {
  return NextResponse.json(
    { error: message, ...(permissionRequired ? { permissionRequired: true } : {}) },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

/** Whether the selected repository already has the runner workflow. `installed: null` means it could not be checked. */
export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const reply = (installed: boolean | null) =>
    NextResponse.json({ installed }, { headers: { "Cache-Control": "no-store" } });

  try {
    const { data: connection, error } = await getSupabaseAdmin()
      .from("github_connections")
      .select("access_token,installation_id,selected_repo")
      .eq("user_id", auth.user.id)
      .maybeSingle();
    const repo = error ? null : normalizeRepositoryFullName(connection?.selected_repo ?? "");
    if (!connection || !repo) return reply(null);
    const credentials = [
      await resolveGithubConnectionCredential({ installationId: connection.installation_id, encryptedOAuthToken: connection.access_token }),
      connection.access_token ? await resolveGithubConnectionCredential({ encryptedOAuthToken: connection.access_token }) : null,
    ];
    let installed: boolean | null = null;
    for (const credential of credentials) {
      if (!credential) continue;
      const existing = await github(`https://api.github.com/repos/${repo}/contents/${TARGET_PATH}`, credential.token);
      if (existing.response.ok) return reply(true);
      if (existing.response.status === 404) installed = false;
    }
    return reply(installed);
  } catch {
    return reply(null);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  const admin = getSupabaseAdmin();
  const { data: settings, error: settingsError } = await admin
    .from("user_settings")
    .select("environment_access_enabled")
    .eq("user_id", auth.user.id)
    .maybeSingle();
  if (settingsError) return failure("Could not verify Environment Access.", 503);
  if (settings?.environment_access_enabled !== true) {
    return failure("Turn on Environment Access in Settings before installing the repository runner.", 403);
  }

  const { data: connection, error } = await admin
    .from("github_connections")
    .select("access_token,installation_id,selected_repo")
    .eq("user_id", auth.user.id)
    .maybeSingle();
  if (error || !connection?.selected_repo) return failure("Connect GitHub and select a repository first.", 409);

  const repo = normalizeRepositoryFullName(connection.selected_repo);
  if (!repo) return failure("The selected repository name is invalid.", 400);
  let credential = await resolveGithubConnectionCredential({
    installationId: connection.installation_id,
    encryptedOAuthToken: connection.access_token,
  });
  if (!credential) return failure("Reconnect GitHub to install the repository runner.", 409);

  let target = await github(`https://api.github.com/repos/${repo}`, credential.token);
  if (!target.response.ok && connection.access_token) {
    const oauthCredential = await resolveGithubConnectionCredential({ encryptedOAuthToken: connection.access_token });
    if (oauthCredential) {
      const oauthTarget = await github(`https://api.github.com/repos/${repo}`, oauthCredential.token);
      if (oauthTarget.response.ok) {
        credential = oauthCredential;
        target = oauthTarget;
      }
    }
  }
  if (!target.response.ok) return failure("Your connected GitHub account cannot access this repository. Grant this account access to the selected repository, then retry.", 403, target.response.status === 403);
  const defaultBranch = String(target.payload?.default_branch ?? "");
  if (!defaultBranch) return failure("GitHub did not return the repository default branch.", 409);

  const existing = await github(`https://api.github.com/repos/${repo}/contents/${TARGET_PATH}`, credential.token);
  if (existing.response.ok) {
    return NextResponse.json({ installed: true, alreadyInstalled: true, repository: repo });
  }
  if (existing.response.status !== 404) {
    return failure("Could not check whether the runner workflow is already installed.", 503);
  }

  // The trusted workflow template ships with this application. Avoid using
  // the user's GitHub credential to read KYVORIX's own repository.
  let workflowContent: string;
  try {
    workflowContent = await readFile(join(process.cwd(), TEMPLATE_FILE), "utf8");
  } catch (error) {
    console.error("[command-execution:install:template-read]", error instanceof Error ? error.message : "unknown");
    return failure("The runner workflow template is missing from this KYVORIX deployment. Redeploy the application with its template file.", 503);
  }
  if (!workflowContent.includes("KYVORIX Universal Environment Runner") || !workflowContent.includes("workflow_dispatch")) {
    return failure("The trusted runner template failed its integrity check.", 503);
  }

  const branch = `kyvorix/install-runner-${randomUUID().slice(0, 8)}`;
  const ref = await github(`https://api.github.com/repos/${repo}/git/ref/heads/${encodeURIComponent(defaultBranch)}`, credential.token);
  const baseSha = ref.payload?.object?.sha;
  if (!ref.response.ok || typeof baseSha !== "string") {
    return failure("Could not read the selected repository's default branch.", 503);
  }

  const branchUrl = `https://api.github.com/repos/${repo}/git/refs`;
  const branchBody = JSON.stringify({ ref: `refs/heads/${branch}`, sha: baseSha });
  let createdBranch = await github(branchUrl, credential.token, {
    method: "POST",
    body: branchBody,
  });
  if (!createdBranch.response.ok && credential.source === "github-app" && connection.access_token) {
    const oauthCredential = await resolveGithubConnectionCredential({ encryptedOAuthToken: connection.access_token });
    if (oauthCredential) {
      const oauthBranch = await github(branchUrl, oauthCredential.token, {
        method: "POST",
        body: branchBody,
      });
      if (oauthBranch.response.ok || oauthBranch.response.status === 403) {
        credential = oauthCredential;
        createdBranch = oauthBranch;
      }
    }
  }
  if (!createdBranch.response.ok) {
    const denied = createdBranch.response.status === 403;
    return failure(denied
      ? "GitHub needs Contents: write permission to create a runner-installation branch."
      : createdBranch.response.status === 404
        ? "GitHub could not find the selected default branch. Refresh the repository selection and reconnect GitHub."
        : createdBranch.response.status === 422
          ? "GitHub rejected the installation branch because the branch name already exists or the base reference changed. Retry to generate a fresh branch."
          : "GitHub could not create the installation branch. Check repository Contents: read/write access.",
      denied ? 403 : createdBranch.response.status === 404 || createdBranch.response.status === 422 ? 409 : 503,
      denied);
  }

  const workflowWriteUrl = `https://api.github.com/repos/${repo}/contents/${TARGET_PATH}`;
  const workflowWriteBody = JSON.stringify({
    message: withKyvorixCoAuthor("Add KYVORIX universal environment runner"),
    content: Buffer.from(workflowContent, "utf8").toString("base64"),
    branch,
  });
  let createdFile = await github(workflowWriteUrl, credential.token, {
    method: "PUT",
    body: workflowWriteBody,
  });

  // GitHub App installation tokens can read/create branches but still lack
  // the separate Workflows permission required to write .github/workflows.
  // If an encrypted OAuth credential is also connected, try it before failing.
  if (!createdFile.response.ok && credential.source === "github-app" && connection.access_token) {
    const oauthCredential = await resolveGithubConnectionCredential({
      encryptedOAuthToken: connection.access_token,
    });
    if (oauthCredential) {
      const oauthFile = await github(workflowWriteUrl, oauthCredential.token, {
        method: "PUT",
        body: workflowWriteBody,
      });
      if (oauthFile.response.ok) {
        credential = oauthCredential;
        createdFile = oauthFile;
      } else {
        createdFile = oauthFile;
      }
    }
  }

  if (!createdFile.response.ok) {
    const status = createdFile.response.status;
    const githubMessage = typeof createdFile.payload?.message === "string"
      ? createdFile.payload.message.slice(0, 180)
      : "";
    if (status === 403) {
      return failure(
        "GitHub denied writing the workflow file. Grant the connected GitHub App Contents: read/write and Workflows: read/write permissions, then refresh its repository access. If using OAuth, reconnect with the workflow scope.",
        403,
        true,
      );
    }
    if (status === 404) {
      return failure(
        "GitHub could not access the installation branch or workflow path. Check that the selected repository and branch are still available, then reconnect GitHub.",
        403,
        true,
      );
    }
    if (status === 422) {
      return failure(
        "GitHub rejected the workflow-file update because the target path or branch state conflicts with an existing file. Refresh the repository selection and retry.",
        409,
      );
    }
    console.error("[command-execution:install:workflow-write]", {
      status,
      message: githubMessage || "No GitHub error message returned",
      repository: repo,
    });
    return failure("GitHub could not add the runner workflow to the installation branch. Check the repository permissions and retry.", 503);
  }

  const pullUrl = `https://api.github.com/repos/${repo}/pulls`;
  const pullBody = JSON.stringify({
    title: "Install KYVORIX Universal Environment Runner",
    head: branch,
    base: defaultBranch,
    body: [
      "## KYVORIX Universal Environment Runner",
      "",
      "This pull request adds the reusable, allowlisted GitHub Actions workflow used by KYVORIX Environment Access.",
      "",
      "- Runs on an ephemeral GitHub-hosted runner.",
      "- Grants the workflow read-only repository contents permission.",
      "- Does not receive repository secrets.",
      "- Supports only validated task IDs (clone, install, build, lint, test, inspect and safe status checks).",
      "- Enforces a four-hour maximum runner duration.",
      "",
      "Review and merge this workflow installation manually. KYVORIX will not merge this pull request.",
    ].join("\n"),
  });
  let pull = await github(pullUrl, credential.token, {
    method: "POST",
    body: pullBody,
  });
  if (!pull.response.ok && credential.source === "github-app" && connection.access_token) {
    const oauthCredential = await resolveGithubConnectionCredential({ encryptedOAuthToken: connection.access_token });
    if (oauthCredential) {
      const oauthPull = await github(pullUrl, oauthCredential.token, {
        method: "POST",
        body: pullBody,
      });
      if (oauthPull.response.ok || oauthPull.response.status === 403) {
        credential = oauthCredential;
        pull = oauthPull;
      }
    }
  }
  if (!pull.response.ok) {
    return failure(pull.response.status === 403
      ? "GitHub needs Pull requests: write permission to open the runner-installation review."
      : "The workflow was added to a branch, but GitHub could not open its pull request. Review the branch manually.", pull.response.status === 403 ? 403 : 503, pull.response.status === 403);
  }

  return NextResponse.json({
    installed: false,
    pullRequestUrl: pull.payload?.html_url ?? null,
    pullRequestNumber: pull.payload?.number ?? null,
    branch,
    repository: repo,
  }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
