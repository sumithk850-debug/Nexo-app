import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createInstallationAccessToken, githubApiHeaders, resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { runFileEditPipeline, type FileEditIssue } from "@/lib/fileEditEngine";

export const runtime = "nodejs";

const MAX_FILES = 50;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
type ChangeKind = "editing" | "creating" | "deleting";
type ProposalFile = { filePath: string; content: string; type: ChangeKind; rawDiff?: string };

function db() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}
function json(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
function safePath(path: string) {
  return Boolean(path) && !path.startsWith("/") && !path.includes("\\") &&
    path.split("/").every((part) => Boolean(part) && part !== "." && part !== "..");
}
function repoParts(value: string) {
  const parts = value.split("/");
  return parts.length === 2 && parts.every((part) => /^[A-Za-z0-9_.-]+$/.test(part))
    ? { owner: parts[0], repo: parts[1] } : null;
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
async function gh(url: string, token: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, headers: { ...githubApiHeaders(token, Boolean(init.body)), ...(init.headers ?? {}) }, cache: "no-store" });
  const text = await response.text();
  return { response, text };
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { userId?: string; repository?: string; files?: ProposalFile[]; commitMessage?: string; mode?: "direct" | "pr"; branchName?: string } | null;
  if (!body || !body.userId || !Array.isArray(body.files) || body.files.length === 0 || body.files.length > MAX_FILES) {
    return json({ error: `Provide between 1 and ${MAX_FILES} proposed files.` }, 400);
  }
  const verified = await requireVerifiedUser(req, body.userId);
  if (verified.response) return verified.response;
  const mode = body.mode ?? "pr";
  if (mode !== "pr") return json({ error: "Repository pushes must target an isolated feature branch and pull request." }, 400);
  if (mode === "pr" && (!body.branchName || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,98}$/.test(body.branchName))) return json({ error: "Provide a valid pull request branch." }, 400);

  const files: ProposalFile[] = [];
  const seen = new Set<string>();
  for (const raw of body.files) {
    const filePath = typeof raw?.filePath === "string" ? raw.filePath.trim() : "";
    const content = typeof raw?.content === "string" ? raw.content : "";
    const rawDiff = typeof raw?.rawDiff === "string" ? raw.rawDiff : undefined;
    if (!safePath(filePath) || seen.has(filePath)) return json({ error: "Each proposed file path must be safe and unique." }, 400);
    if (!["editing", "creating", "deleting"].includes(raw?.type)) return json({ error: "Unsupported file change type." }, 400);
    if (rawDiff && (raw.type !== "editing" || content.length > 0)) {
      return json({ error: "A file edit must provide either complete updated content or one unified diff, not both." }, 400);
    }
    if (raw.type !== "deleting" && Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) return json({ error: "A proposed file is too large." }, 400);
    if (rawDiff && Buffer.byteLength(rawDiff, "utf8") > MAX_FILE_BYTES) return json({ error: "A proposed patch is too large." }, 400);
    if (raw.type === "editing" && !rawDiff && !content.trim()) return json({ error: "An edit requires complete updated file content or a unified diff." }, 400);
    seen.add(filePath);
    files.push({ filePath, content, type: raw.type, ...(rawDiff ? { rawDiff } : {}) });
  }

  const supabase = db();
  const { data: connection } = await supabase.from("github_connections")
    .select("selected_repo, installation_id, access_token")
    .eq("user_id", verified.user.id).maybeSingle();
  if (!connection) return json({ error: "GitHub is not connected." }, 404);
  const targetRepo = connection.selected_repo ?? (typeof body.repository === "string" ? body.repository.trim() : "");
  if (!targetRepo) return json({ error: "All Repositories is selected. Specify the exact owner/repository in the repository field." }, 400);
  if (connection.selected_repo && body.repository && body.repository.toLowerCase() !== connection.selected_repo.toLowerCase()) {
    return json({ error: "Settings restricts GitHub access to the selected repository." }, 403);
  }
  const parts = repoParts(targetRepo);
  if (!parts) return json({ error: "Provide a valid owner/repository target." }, 400);
  let credential = await resolveGithubConnectionCredential({ installationId: connection.installation_id, encryptedOAuthToken: connection.access_token });
  if (!credential || (connection.installation_id && credential.source !== "github-app")) {
    return json({ error: "The GitHub App installation is unavailable. Reconnect the App before proposing changes." }, 409);
  }
  if (credential.source === "github-app" && connection.installation_id) {
    const access = await gh("https://api.github.com/repos/" + parts.owner + "/" + parts.repo, credential.token);
    if (!access.response.ok) return json({ error: "The target repository is not included in the GitHub App installation." }, 403);
    const metadata = JSON.parse(access.text) as { id?: number };
    if (!Number.isSafeInteger(metadata.id)) return json({ error: "GitHub did not return a valid repository id." }, 409);
    const scoped = await createInstallationAccessToken(connection.installation_id, [metadata.id as number]);
    credential = { token: scoped.token, source: "github-app", expiresAt: scoped.expiresAt };
  }

  const api = `https://api.github.com/repos/${parts.owner}/${parts.repo}`;
  const repo = await gh(api, credential.token);
  if (!repo.response.ok) return json({ error: "The target repository could not be verified inside the connected GitHub access scope." }, 409);
  let repoData = JSON.parse(repo.text) as { default_branch?: string; permissions?: { push?: boolean } };

  if (!repoData.default_branch || repoData.permissions?.push !== true) {
    return json({
      error: "The connected GitHub integration does not have verified write access. Reconnect GitHub with repository Contents Read & Write access, or select a repository where your account has push permission.",
      needsWriteAccess: true,
    }, 403);
  }

  const branch = encodeURIComponent(repoData.default_branch);
  const ref = await gh(`${api}/git/ref/heads/${branch}`, credential.token);
  if (!ref.response.ok) return json({ error: "The repository branch could not be read." }, 409);
  const refData = JSON.parse(ref.text) as { object?: { sha?: string } };
  const baseCommitSha = refData.object?.sha;
  if (!baseCommitSha) return json({ error: "GitHub did not return the current branch commit." }, 409);
  const commit = await gh(`${api}/git/commits/${baseCommitSha}`, credential.token);
  if (!commit.response.ok) return json({ error: "The repository base commit could not be read." }, 409);
  const baseTreeSha = (JSON.parse(commit.text) as { tree?: { sha?: string } }).tree?.sha;
  if (!baseTreeSha) return json({ error: "GitHub did not return the current repository tree." }, 409);

  const tree = await gh(`${api}/git/trees/${baseTreeSha}?recursive=1`, credential.token);
  if (!tree.response.ok) return json({ error: "The repository tree could not be verified." }, 409);
  const treeData = JSON.parse(tree.text) as { truncated?: boolean; tree?: Array<{ path: string; type: string; sha: string }> };
  if (treeData.truncated || !Array.isArray(treeData.tree)) return json({ error: "The repository is too large to verify safely." }, 409);
  const existing = new Map(treeData.tree.filter((entry) => entry.type === "blob").map((entry) => [entry.path, entry.sha]));
  for (const file of files) {
    if ((file.type === "editing" || file.type === "deleting") && !existing.has(file.filePath)) return json({ error: `File no longer exists: ${file.filePath}` }, 409);
    if (file.type === "creating" && existing.has(file.filePath)) return json({ error: `File already exists: ${file.filePath}` }, 409);
  }

  const validationFailures: Array<{ filePath: string; errors: FileEditIssue[] }> = [];
  const validationSummary: Array<{ filePath: string; mode: ChangeKind; hunkCount: number; addedLines: number; removedLines: number; warnings: FileEditIssue[] }> = [];
  for (const file of files) {
    let originalContent = "";
    if (file.type === "editing" || file.type === "deleting") {
      const sha = existing.get(file.filePath);
      if (sha) {
        const blob = await gh(`${api}/git/blobs/${sha}`, credential.token);
        if (!blob.response.ok) {
          return json({ error: `Could not read original file for validation: ${file.filePath}` }, 409);
        }
        const decoded = decodeGitHubBlob(blob.text);
        if (decoded === null) {
          return json({ error: `Could not decode original file content for validation: ${file.filePath}` }, 409);
        }
        originalContent = decoded;
      }
    }
    const pipeline = runFileEditPipeline({
      filePath: file.filePath,
      mode: file.type,
      originalContent,
      updatedContent: file.content,
      rawDiff: file.rawDiff,
    });
    if (!pipeline.readyToPush) {
      validationFailures.push({ filePath: file.filePath, errors: pipeline.errors });
    } else {
      // Persist only the reconstructed complete file. The original patch is
      // never sent to the commit stage as a second, independent edit path.
      file.content = pipeline.normalizedUpdated;
      delete file.rawDiff;
      validationSummary.push({
        filePath: file.filePath,
        mode: file.type,
        hunkCount: pipeline.stats.hunkCount,
        addedLines: pipeline.stats.addedLines,
        removedLines: pipeline.stats.removedLines,
        warnings: pipeline.warnings,
      });
    }
  }
  if (validationFailures.length > 0) {
    return json({
      error: `Full-file validation failed. No proposal was saved. ${validationFailures.slice(0, 3).map((failure) => `${failure.filePath}: ${failure.errors[0]?.message ?? "invalid"}`).join(" | ")}`,
      validationFailures,
    }, 422);
  }

  const { data, error } = await supabase.from("github_write_proposals").insert({
    user_id: verified.user.id,
    repo_full_name: targetRepo,
    base_commit_sha: baseCommitSha,
    base_tree_sha: baseTreeSha,
    default_branch: repoData.default_branch,
    commit_message: (typeof body.commitMessage === "string" && body.commitMessage.trim() ? body.commitMessage.trim() : "Prepared repository update").slice(0, 500),
    files,
    target_mode: mode,
    target_branch: mode === "pr" ? body.branchName : null,
  }).select("id, expires_at").single();
  if (error || !data) return json({ error: "The prepared proposal could not be saved." }, 500);
  return json({ proposalId: data.id, expiresAt: data.expires_at, validationSummary }, 201);
}

export async function DELETE(req: NextRequest) {
  const body = await req.json().catch(() => null) as { userId?: string; proposalId?: string } | null;
  if (!body?.userId || typeof body.proposalId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.proposalId)) {
    return json({ error: "A valid proposal identifier is required." }, 400);
  }
  const verified = await requireVerifiedUser(req, body.userId);
  if (verified.response) return verified.response;
  const { data, error } = await db().from("github_write_proposals")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", body.proposalId)
    .eq("user_id", verified.user.id)
    .is("consumed_at", null)
    .select("id")
    .maybeSingle();
  if (error) return json({ error: "The pending proposal could not be cancelled." }, 500);
  if (!data) return json({ error: "The proposal is expired, already used, or unavailable." }, 409);
  return json({ cancelled: true });
}
