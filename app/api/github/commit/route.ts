import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  createInstallationAccessToken,
  githubApiHeaders,
  resolveGithubConnectionCredential,
} from "@/lib/githubApp.server";
import {
  checkGithubOAuthRepositoryWrite,
} from "@/lib/githubOAuth.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { classifyApprovalReply } from "@/lib/commandApproval";
import { runFileEditPipeline, type FileEditIssue } from "@/lib/fileEditEngine";
import { withKyvorixCoAuthor } from "@/lib/commitAttribution";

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

function decodeGitHubBlob(rawText: string): string | null {
  try {
    const parsed = JSON.parse(rawText) as { content?: unknown; encoding?: unknown };
    if (typeof parsed.content !== "string") return null;
    if (parsed.encoding === "base64") {
      return Buffer.from(parsed.content.replace(/\s+/g, ""), "base64").toString("utf8");
    }
    return parsed.content;
  } catch {
    return null;
  }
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

export async function POST(req: NextRequest) {
  const requestBody = await req.json().catch(() => null);
  if (!requestBody || typeof requestBody !== "object") {
    return json({ error: "Invalid commit request." }, 400);
  }

  const { userId, proposalId, approvalMessage } = requestBody as {
    userId?: string;
    proposalId?: string;
    approvalMessage?: string;
  };
  let files: CommitFile[] = [];
  let commitMessage = "";
  let branchName: string | undefined;

  if (!userId || !proposalId || !/^[0-9a-f-]{36}$/i.test(proposalId)) {
    return json({ error: "A valid prepared repository proposal is required before pushing." }, 403);
  }
  if (classifyApprovalReply(approvalMessage) !== "approve") {
    return json({ error: "A clear approval in the chat is required before pushing. No repository changes were made." }, 403);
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

  if (connectionError || !connection) {
    return json({ error: "GitHub is not connected. Reconnect the GitHub App before approving changes." }, 400);
  }
  if (connection.selected_repo && connection.selected_repo.toLowerCase() !== String(approvedRepo).toLowerCase()) {
    return json({ error: "Settings restricts access to a different repository than the one in this proposal. Review the change again." }, 409);
  }
  const repository = normalizeRepo(String(approvedRepo ?? ""));
  if (!repository) {
    return json({ error: "The prepared proposal does not contain a valid repository target." }, 400);
  }

  const credential = await resolveGithubConnectionCredential({
    installationId: connection.installation_id,
    encryptedOAuthToken: connection.access_token,
  });
  if (!credential || (connection.installation_id && credential.source !== "github-app")) {
    return json({ error: "The GitHub App installation is unavailable. Reconnect it before approving changes.", needsWriteAccess: true }, 409);
  }

  let serverToken = credential.token;
  const credentialSource = credential.source;
  if (credentialSource === "github-app" && connection.installation_id) {
    const access = await githubRequest(`https://api.github.com/repos/${repository.owner}/${repository.repo}`, {
      headers: githubApiHeaders(serverToken),
    });
    if (!access.response.ok) {
      return json({ error: "The proposal repository is not included in the connected GitHub App installation.", needsWriteAccess: true }, 403);
    }
    const metadata = JSON.parse(access.text) as { id?: number };
    if (!Number.isSafeInteger(metadata.id)) return json({ error: "GitHub did not return a valid repository id." }, 409);
    const scoped = await createInstallationAccessToken(connection.installation_id, [metadata.id as number]);
    serverToken = scoped.token;
  } else {
    const oauthWriteCheck = await checkGithubOAuthRepositoryWrite(serverToken, String(approvedRepo));
    if (!oauthWriteCheck.canWrite) {
      return json({ error: "Your linked GitHub account cannot push to the proposed repository." }, 403);
    }
  }

  const api = (path: string) =>
    `https://api.github.com/repos/${repository.owner}/${repository.repo}${path ? `/${path}` : ""}`;
  const headers = githubApiHeaders(serverToken, true);
  const repositoryResponse = await githubRequest(api(""), { headers });
  if (!repositoryResponse.response.ok) {
    return json({ error: `Could not read the proposed repository: ${safeGitHubMessage(repositoryResponse.text)}` }, 403);
  }
  const repositoryData = JSON.parse(repositoryResponse.text) as { default_branch?: string; permissions?: { push?: boolean } };
  if (repositoryData.permissions?.push !== true) {
    return json({ error: "The connected GitHub integration does not have verified write permission for this repository. Update the App's repository permissions and reconnect.", needsWriteAccess: true }, 403);
  }
  const defaultBranch = repositoryData.default_branch;
  if (!defaultBranch) return json({ error: "GitHub did not provide a default branch for this repository." }, 400);
  if (branchName === defaultBranch) {
    return json({ error: "A pull request branch must be different from the repository default branch." }, 400);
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

  // Pre-push full-file integrity, syntax, diff, anchor & round-trip verification gate.
  const prePushFailures: Array<{ filePath: string; errors: FileEditIssue[] }> = [];
  const validationSummaries: Array<{ filePath: string; mode: ChangeKind; hunkCount: number; addedLines: number; removedLines: number; warnings: FileEditIssue[] }> = [];
  for (const file of files) {
    const existing = existingEntries.get(file.filePath);
    let originalContent = "";
    if ((file.type === "editing" || file.type === "deleting") && existing?.sha) {
      const origBlobResponse = await githubRequest(api(`git/blobs/${existing.sha}`), { headers });
      if (!origBlobResponse.response.ok) {
        return json({ error: `Could not read original file for pre-push validation: ${file.filePath}` }, 409);
      }
      const decoded = decodeGitHubBlob(origBlobResponse.text);
      if (decoded === null) {
        return json({ error: `Could not decode original file content for pre-push validation: ${file.filePath}` }, 409);
      }
      originalContent = decoded;
    }
    const pipeline = runFileEditPipeline({
      filePath: file.filePath,
      mode: file.type,
      originalContent,
      updatedContent: file.content,
    });
    if (!pipeline.readyToPush) {
      prePushFailures.push({ filePath: file.filePath, errors: pipeline.errors });
      validationResults.push({
        filePath: file.filePath,
        success: false,
        error: pipeline.errors.map((err) => err.message).join(" | "),
      });
    } else {
      validationSummaries.push({
        filePath: file.filePath,
        mode: file.type,
        hunkCount: pipeline.stats.hunkCount,
        addedLines: pipeline.stats.addedLines,
        removedLines: pipeline.stats.removedLines,
        warnings: pipeline.warnings,
      });
    }
  }
  if (prePushFailures.length > 0) {
    return json({
      success: false,
      error: `Pre-push review failed. No files were pushed to GitHub. ${prePushFailures.slice(0, 3).map((failure) => `${failure.filePath}: ${failure.errors[0]?.message ?? "invalid"}`).join(" | ")}`,
      results: validationResults,
      validationFailures: prePushFailures,
    }, 422);
  }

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
    body: JSON.stringify({ message: withKyvorixCoAuthor(message), tree: newTree.sha, parents: [baseCommitSha] }),
  });
  if (!newCommitResponse.response.ok) {
    return json({ error: `GitHub could not create the approved commit: ${safeGitHubMessage(newCommitResponse.text)}` }, 400);
  }
  const newCommit = JSON.parse(newCommitResponse.text) as { sha?: string };
  if (!newCommit.sha) return json({ error: "GitHub did not return the approved commit." }, 400);

  const targetBranch = branchName!;
  let prHtmlUrl: string | null = null;
  let prWarning: string | null = null;

  const newRefResponse = await githubRequest(api("git/refs"), {
    method: "POST",
    headers,
    body: JSON.stringify({ ref: `refs/heads/${targetBranch}`, sha: newCommit.sha }),
  });
  if (!newRefResponse.response.ok) {
    return json({ error: `GitHub could not create the pull-request branch, so no changes were applied. The proposal remains available for a safe retry: ${safeGitHubMessage(newRefResponse.text)}` }, 409);
  }

  const pullRequestResponse = await githubRequest(api("pulls"), {
    method: "POST",
    headers,
    body: JSON.stringify({
      title: message,
      head: targetBranch,
      base: defaultBranch,
      body: "This pull request was created from a chat-approved KYVORIX repository change. Please review before merging.",
    }),
  });
  if (pullRequestResponse.response.ok) {
    const pullRequest = JSON.parse(pullRequestResponse.text) as { html_url?: string };
    prHtmlUrl = pullRequest.html_url ?? null;
  } else {
    prWarning = `The feature branch was pushed, but GitHub could not open the pull request: ${safeGitHubMessage(pullRequestResponse.text)}`;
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
    validationSummary: validationSummaries,
    commitSha: newCommit.sha,
    commitUrl,
    compareUrl: `https://github.com/${repository.owner}/${repository.repo}/compare/${baseCommitSha}...${newCommit.sha}`,
    branch: targetBranch,
    prHtmlUrl,
    prWarning,
    mode: "pr",
  });
}
