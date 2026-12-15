import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  githubApiHeaders,
  resolveGithubConnectionCredential,
} from "@/lib/githubApp.server";
import {
  checkGithubOAuthRepositoryWrite,
  resolveGithubOAuthToken,
} from "@/lib/githubOAuth.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { classifyApprovalReply } from "@/lib/commandApproval";

export const runtime = "nodejs";

const MAX_FILES_PER_COMMIT = 50;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

type ChangeKind = "editing" | "creating" | "deleting";

interface CommitFile {
  filePath: string;
  content: string;
  type: ChangeKind;
}

interface GitTreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
}

function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function safeGitHubMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as { message?: unknown };
    if (typeof parsed.message === "string") return parsed.message.slice(0, 240);
  } catch {
    // Use the generic message below when the provider response is not JSON.
  }
  return "GitHub rejected this request.";
}

async function githubRequest(url: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const text = await response.text().catch(() => "");
  return { response, text };
}

function normalizeRepo(fullName: string): { owner: string; repo: string } | null {
  const parts = fullName.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1] || /\s/.test(fullName)) return null;
  return { owner: parts[0], repo: parts[1] };
}

function isSafePath(path: string): boolean {
  return (
    Boolean(path) &&
    !path.startsWith("/") &&
    !path.includes("\\") &&
    !path.includes("\0") &&
    path.split("/").every((part) => Boolean(part) && part !== "." && part !== "..")
  );
}

function isSafeBranchName(branchName: string): boolean {
  return (
    Boolean(branchName) &&
    branchName.length <= 240 &&
    !branchName.startsWith("/") &&
    !branchName.endsWith("/") &&
    !branchName.includes("..") &&
    !branchName.includes("//") &&
    !/[~^:?*\\[\s]/.test(branchName) &&
    !branchName.endsWith(".lock")
  );
}

/**
 * POST /api/github/commit
 *
 * This endpoint accepts only a clear approval reply supplied from the user's chat.
 * It uses a verified server-held per-user credential
 * (an installed GitHub App when available, otherwise the user's OAuth token),
 * never a browser-supplied token, and makes one atomic multi-file commit using
 * GitHub's Git Data API.
 */
export async function POST(req: NextRequest) {
  const requestBody = await req.json().catch(() => null);
  if (!requestBody || typeof requestBody !== "object") {
    return json({ error: "Invalid commit request." }, 400);
  }

  let { userId, files, commitMessage, mode = "direct", branchName, proposalId } = requestBody as {
    userId?: string;
    files?: CommitFile[];
    commitMessage?: string;
    mode?: "direct" | "pr";
    branchName?: string;
    proposalId?: string;
    approvalMessage?: string;
  };

  if (!userId || !proposalId || !/^[0-9a-f-]{36}$/i.test(proposalId)) {
    return json({ error: "A valid prepared repository proposal is required before pushing." }, 403);
  }
  if (classifyApprovalReply((requestBody as { approvalMessage?: unknown }).approvalMessage) !== "approve") {
    return json({ error: "A clear approval in the chat is required before pushing. No repository changes were made." }, 403);
  }
  if (mode !== "direct" && mode !== "pr") {
    return json({ error: "Unsupported commit mode." }, 400);
  }
  if (mode === "pr" && (!branchName || !isSafeBranchName(branchName))) {
    return json({ error: "Provide a valid branch name for a pull request." }, 400);
  }

  const verified = await requireVerifiedUser(req, userId);
  if (verified.response) return verified.response;

  const supabase = getSupabaseAdmin();
  const { data: proposal, error: proposalError } = await supabase
    .from("github_write_proposals")
    .select("id, repo_full_name, base_commit_sha, default_branch, commit_message, files, target_mode, target_branch, expires_at, consumed_at")
    .eq("id", proposalId)
    .eq("user_id", verified.user.id)
    .maybeSingle();
  if (proposalError || !proposal || proposal.consumed_at || new Date(proposal.expires_at).getTime() <= Date.now()) {
    return json({ error: "This repository proposal has expired or was already used. Prepare the change again." }, 409);
  }
  if (proposal.target_mode !== "pr" || typeof proposal.target_branch !== "string" || !isSafeBranchName(proposal.target_branch)) {
    return json({ error: "Repository pushes must use the verified feature-branch pull-request workflow. No files were pushed." }, 409);
  }
  if (!Array.isArray(proposal.files)) {
    return json({ error: "The prepared repository proposal is invalid." }, 409);
  }
  files = proposal.files as CommitFile[];
  commitMessage = proposal.commit_message;
  mode = "pr";
  branchName = proposal.target_branch;
  const approvedRepo = proposal.repo_full_name;
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES_PER_COMMIT) {
    return json({ error: `Provide between 1 and ${MAX_FILES_PER_COMMIT} files to commit.` }, 400);
  }

  const validationResults: Array<{ filePath: string; success: boolean; error?: string }> = [];
  const uniquePaths = new Set<string>();
  for (const file of files) {
    const filePath = typeof file?.filePath === "string" ? file.filePath.trim() : "";
    const content = typeof file?.content === "string" ? file.content : "";
    if (!isSafePath(filePath)) {
      validationResults.push({ filePath, success: false, error: "The file path is not allowed." });
    } else if (uniquePaths.has(filePath)) {
      validationResults.push({ filePath, success: false, error: "The same file was proposed more than once." });
    } else if (file.type !== "editing" && file.type !== "creating" && file.type !== "deleting") {
      validationResults.push({ filePath, success: false, error: "The file change type is not supported." });
    } else if (file.type !== "deleting" && Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
      validationResults.push({ filePath, success: false, error: "The proposed file is too large to commit safely." });
    }
    uniquePaths.add(filePath);
  }
  if (validationResults.length > 0) return json({ success: false, results: validationResults }, 400);

  const { data: connection, error: connectionError } = await supabase
    .from("github_connections")
    .select("selected_repo, installation_id, access_token")
    .eq("user_id", verified.user.id)
    .maybeSingle();

  if (connectionError || !connection?.selected_repo) {
    return json({ error: "No GitHub repository is selected. Choose one in Settings before approving changes." }, 400);
  }
  if (connection.selected_repo !== approvedRepo) {
    return json({ error: "The selected repository changed after approval. Review the change again." }, 409);
  }
  const repository = normalizeRepo(connection.selected_repo);
  if (!repository) {
    return json({ error: "The selected GitHub repository is invalid. Select it again in Settings." }, 400);
  }

  // Prefer the narrower GitHub App installation token when it can access the
  // selected repository. A GitHub App can be installed for only selected
  // repositories, so a successful token exchange alone does not prove this
  // repository is in scope; 403/404 reads below safely fall back to verified
  // OAuth access before any repository mutation is attempted.
  // Use the same credential resolver as the proposal step (App installation
  // token first, encrypted OAuth connection as the fallback) so both routes
  // always pick the same credential for the same user.
  const credential = await resolveGithubConnectionCredential({
    installationId: connection.installation_id,
    encryptedOAuthToken: connection.access_token,
  });
  if (!credential) {
    return json(
      {
        error: "GitHub needs to be reconnected before repository changes can be approved.",
        needsWriteAccess: true,
      },
      409
    );
  }
  let serverToken: string = credential.token;
  let credentialSource: "github-app" | "oauth" = credential.source;

  if (credentialSource === "oauth") {
    const oauthWriteCheck = await checkGithubOAuthRepositoryWrite(serverToken, connection.selected_repo);
    if (!oauthWriteCheck.canWrite) {
      return json(
        {
          error: "Your connected GitHub account cannot push to the selected repository. Reconnect GitHub and grant repository access, or select a repository where you have write permission.",
          needsWriteAccess: true,
        },
        403
      );
    }
  }

  // An empty path must produce https://api.github.com/repos/{owner}/{repo} with no
  // trailing slash, matching the other GitHub helpers. The repository read used
  // to end in "/", which differs from the proposal step that verified the same repo.
  const api = (path: string) =>
    `https://api.github.com/repos/${repository.owner}/${repository.repo}${path ? `/${path}` : ""}`;
  let headers = githubApiHeaders(serverToken, true);

  // Resolve the repository's configured default branch. Never assume "main".
  let repositoryResponse = await githubRequest(api(""), { headers });
  const repositoryAccessDenied = repositoryResponse.response.status === 403 || repositoryResponse.response.status === 404;

  if (credentialSource === "github-app" && repositoryAccessDenied) {
    const oauthToken = resolveGithubOAuthToken(connection.access_token);
    const oauthWriteCheck = oauthToken
      ? await checkGithubOAuthRepositoryWrite(oauthToken, connection.selected_repo)
      : { canWrite: false as const };

    if (oauthToken && oauthWriteCheck.canWrite) {
      // The App installation is not scoped to this repo, but the user's
      // verified OAuth connection can write it. Re-read the repository with
      // that user-authorized fallback before proceeding.
      serverToken = oauthToken;
      credentialSource = "oauth";
      headers = githubApiHeaders(serverToken, true);
      repositoryResponse = await githubRequest(api(""), { headers });
    }
  }

  if (!repositoryResponse.response.ok) {
    if (credentialSource === "github-app" && repositoryAccessDenied) {
      return json(
        {
          error: "The selected repository is not included in the connected GitHub App installation, and the saved GitHub connection could not verify push access. Reconnect GitHub with access to this repository, then try again.",
          needsWriteAccess: true,
        },
        403,
      );
    }
    const finalStatus = repositoryResponse.response.status;
    if (finalStatus === 403 || finalStatus === 404) {
      // GitHub answers 404 (and sometimes 403) when the connected account cannot
      // see the repository, so a bare "Not Found" is misleading. Say what to fix.
      // This uses the status of the final read, which may be the OAuth re-read.
      return json(
        {
          error: `GitHub could not find or access the selected repository with the connected account (HTTP ${finalStatus}). Reconnect GitHub with access to this repository, or select a repository you can push to.`,
          needsWriteAccess: true,
        },
        403,
      );
    }
    return json({ error: `Could not read the selected repository: ${safeGitHubMessage(repositoryResponse.text)}` }, 400);
  }
  let repositoryData = JSON.parse(repositoryResponse.text) as { default_branch?: string; permissions?: { push?: boolean } };
  // An installation token can sometimes read repository metadata even when the
  // installed App has Contents permission set to read-only. Do not wait until
  // blob/tree/ref creation fails: use the user's verified OAuth write token
  // before starting any mutation operation.
  if (credentialSource === "github-app" && repositoryData.permissions?.push !== true) {
    const oauthToken = resolveGithubOAuthToken(connection.access_token);
    const oauthWriteCheck = oauthToken
      ? await checkGithubOAuthRepositoryWrite(oauthToken, connection.selected_repo)
      : { canWrite: false as const };

    if (oauthToken && oauthWriteCheck.canWrite) {
      serverToken = oauthToken;
      credentialSource = "oauth";
      headers = githubApiHeaders(serverToken, true);
      repositoryResponse = await githubRequest(api(""), { headers });
      if (!repositoryResponse.response.ok) {
        return json(
          {
            error: `Could not verify GitHub write access: ${safeGitHubMessage(repositoryResponse.text)}`,
            needsWriteAccess: true,
          },
          403,
        );
      }
      repositoryData = JSON.parse(repositoryResponse.text) as { default_branch?: string; permissions?: { push?: boolean } };
    }
  }
  const defaultBranch = repositoryData.default_branch;
  if (!defaultBranch) return json({ error: "GitHub did not provide a default branch for this repository." }, 400);
  if (mode === "pr" && branchName === defaultBranch) {
    return json({ error: "A pull request branch must be different from the repository default branch." }, 400);
  }
  if (repositoryData.permissions?.push !== true) {
    return json({ error: "The connected GitHub integration can read this repository but does not have verified write access. Reconnect GitHub with Read & Write Access, then approve the change again.", needsWriteAccess: true }, 403);
  }

  const encodedDefaultBranch = encodeURIComponent(defaultBranch);
  const refResponse = await githubRequest(api(`git/ref/heads/${encodedDefaultBranch}`), { headers });
  if (!refResponse.response.ok) {
    return json({ error: `Could not read the default branch: ${safeGitHubMessage(refResponse.text)}` }, 400);
  }
  const refData = JSON.parse(refResponse.text) as { object?: { sha?: string } };
  const baseCommitSha = refData.object?.sha;
  if (!baseCommitSha) return json({ error: "GitHub did not provide the default branch commit." }, 400);
  if (baseCommitSha !== proposal.base_commit_sha) {
    return json({ error: "The repository changed after approval. No files were written; review the change again." }, 409);
  }

  const baseCommitResponse = await githubRequest(api(`git/commits/${baseCommitSha}`), { headers });
  if (!baseCommitResponse.response.ok) {
    return json({ error: `Could not read the base commit: ${safeGitHubMessage(baseCommitResponse.text)}` }, 400);
  }
  const baseCommitData = JSON.parse(baseCommitResponse.text) as { tree?: { sha?: string } };
  const baseTreeSha = baseCommitData.tree?.sha;
  if (!baseTreeSha) return json({ error: "GitHub did not provide the base repository tree." }, 400);

  // A recursive tree lets Kyvorix verify the approved diff against the current
  // repository state and preserve the original executable mode when editing.
  const treeResponse = await githubRequest(api(`git/trees/${baseTreeSha}?recursive=1`), { headers });
  if (!treeResponse.response.ok) {
    return json({ error: `Could not read the repository tree: ${safeGitHubMessage(treeResponse.text)}` }, 400);
  }
  const treeData = JSON.parse(treeResponse.text) as { truncated?: boolean; tree?: GitTreeEntry[] };
  if (treeData.truncated || !Array.isArray(treeData.tree)) {
    return json({ error: "The repository tree is too large to verify safely. Narrow the approved change set and try again." }, 409);
  }
  const existingEntries = new Map(treeData.tree.filter((entry) => entry.type === "blob").map((entry) => [entry.path, entry]));

  for (const file of files) {
    const existing = existingEntries.get(file.filePath);
    if ((file.type === "editing" || file.type === "deleting") && !existing) {
      validationResults.push({ filePath: file.filePath, success: false, error: "The file no longer exists in the selected repository." });
    }
    if (file.type === "creating" && existing) {
      validationResults.push({ filePath: file.filePath, success: false, error: "The file already exists in the selected repository." });
    }
  }
  if (validationResults.length > 0) return json({ success: false, results: validationResults }, 409);

  const blobs = new Map<string, string>();
  for (const file of files) {
    if (file.type === "deleting") continue;
    const blobResponse = await githubRequest(api("git/blobs"), {
      method: "POST",
      headers,
      body: JSON.stringify({ content: file.content, encoding: "utf-8" }),
    });
    if (!blobResponse.response.ok) {
      return json(
        {
          success: false,
          results: [{ filePath: file.filePath, success: false, error: `GitHub could not prepare this file: ${safeGitHubMessage(blobResponse.text)}` }],
        },
        400
      );
    }
    const blobData = JSON.parse(blobResponse.text) as { sha?: string };
    if (!blobData.sha) return json({ error: `GitHub did not return a file reference for ${file.filePath}.` }, 400);
    blobs.set(file.filePath, blobData.sha);
  }

  const changes = files.map((file) => {
    const existing = existingEntries.get(file.filePath);
    if (file.type === "deleting") {
      return { path: file.filePath, mode: existing?.mode ?? "100644", type: "blob", sha: null };
    }
    return {
      path: file.filePath,
      mode: existing?.mode ?? "100644",
      type: "blob",
      sha: blobs.get(file.filePath),
    };
  });

  const newTreeResponse = await githubRequest(api("git/trees"), {
    method: "POST",
    headers,
    body: JSON.stringify({ base_tree: baseTreeSha, tree: changes }),
  });
  if (!newTreeResponse.response.ok) {
    return json({ error: `GitHub could not build the approved file tree: ${safeGitHubMessage(newTreeResponse.text)}` }, 400);
  }
  const newTree = JSON.parse(newTreeResponse.text) as { sha?: string };
  if (!newTree.sha) return json({ error: "GitHub did not return the approved file tree." }, 400);

  const message = typeof commitMessage === "string" && commitMessage.trim()
    ? commitMessage.trim().slice(0, 500)
    : `chore: approved Kyvorix repository update (${files.length} files)`;
  const newCommitResponse = await githubRequest(api("git/commits"), {
    method: "POST",
    headers,
    body: JSON.stringify({ message, tree: newTree.sha, parents: [baseCommitSha] }),
  });
  if (!newCommitResponse.response.ok) {
    return json({ error: `GitHub could not create the approved commit: ${safeGitHubMessage(newCommitResponse.text)}` }, 400);
  }
  const newCommit = JSON.parse(newCommitResponse.text) as { sha?: string };
  if (!newCommit.sha) return json({ error: "GitHub did not return the approved commit." }, 400);

  let targetBranch = defaultBranch;
  let prHtmlUrl: string | null = null;
  let prWarning: string | null = null;

  if (mode === "pr") {
    targetBranch = branchName!;
    const newRefResponse = await githubRequest(api("git/refs"), {
      method: "POST",
      headers,
      body: JSON.stringify({ ref: `refs/heads/${targetBranch}`, sha: newCommit.sha }),
    });
    if (!newRefResponse.response.ok) {
      return json({ error: `GitHub could not create the pull-request branch, so no changes were applied. The approval is still valid, so you can try again: ${safeGitHubMessage(newRefResponse.text)}` }, 409);
    }

    const pullRequestResponse = await githubRequest(api("pulls"), {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: message,
        head: targetBranch,
        base: defaultBranch,
        body: "This pull request was created from an approved Kyvorix repository change. Please review before merging.",
      }),
    });
    if (pullRequestResponse.response.ok) {
      const pullRequest = JSON.parse(pullRequestResponse.text) as { html_url?: string };
      prHtmlUrl = pullRequest.html_url ?? null;
    } else {
      prWarning = `The branch was created, but GitHub could not open the pull request: ${safeGitHubMessage(pullRequestResponse.text)}`;
    }
  } else {
    const updateRefResponse = await githubRequest(api(`git/refs/heads/${encodedDefaultBranch}`), {
      method: "PATCH",
      headers,
      body: JSON.stringify({ sha: newCommit.sha, force: false }),
    });
    if (!updateRefResponse.response.ok) {
      return json({ error: `GitHub could not update ${defaultBranch}, so no changes were applied. If the branch moved, review the change again; otherwise you can try again: ${safeGitHubMessage(updateRefResponse.text)}` }, 409);
    }
  }

  const { error: consumeError } = await supabase
    .from("github_write_proposals")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", proposalId)
    .eq("user_id", verified.user.id)
    .is("consumed_at", null);
  if (consumeError) {
    console.error("[github-commit] Could not mark proposal consumed", consumeError.message);
  }

  const commitUrl = `https://github.com/${repository.owner}/${repository.repo}/commit/${newCommit.sha}`;
  return json({
    success: true,
    results: files.map((file) => ({ filePath: file.filePath, success: true })),
    commitSha: newCommit.sha,
    commitUrl,
    compareUrl: `https://github.com/${repository.owner}/${repository.repo}/compare/${baseCommitSha}...${newCommit.sha}`,
    branch: targetBranch,
    prHtmlUrl,
    prWarning,
    mode,
  });
}
