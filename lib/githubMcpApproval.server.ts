import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { githubApiHeaders, resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import { classifyApprovalReply } from "@/lib/commandApproval";
import { getGitHubMcpToolDefinitions, callGitHubMcpTool } from "@/lib/githubMcp.server";
import { isMcpWriteToolName, isSupportedGitHubMcpWriteToolName } from "@/lib/githubMcpSchema";
import { validateToolCall } from "@/lib/toolCallGuard";
import { detectTruncationMarkers, validateFileSyntax } from "@/lib/fileEditEngine";
import { withKyvorixCoAuthor } from "./commitAttribution";

export interface PendingGitHubMcpWriteApproval {
  id: string;
  user_id: string;
  repo_full_name: string;
  tool_name: string;
  arguments: Record<string, unknown>;
  arguments_sha256: string;
  summary: string;
  created_at: string;
  expires_at: string;
  consumed_at: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (isRecord(value)) return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}";
  return JSON.stringify(value) ?? "null";
}

function requestedRepository(args: Record<string, unknown>, selected: string): string {
  if (typeof args.repository_full_name === "string") return args.repository_full_name;
  if (typeof args.repository === "string" && args.repository.includes("/")) return args.repository;
  if (typeof args.owner === "string" && typeof args.repo === "string") return args.owner + "/" + args.repo;
  return selected;
}

async function getDefaultBranch(userId: string, selectedRepo: string): Promise<string> {
  const admin = getSupabaseAdmin();
  const { data: connection, error } = await admin.from("github_connections")
    .select("selected_repo,installation_id,access_token").eq("user_id", userId).maybeSingle();
  if (error || !connection?.selected_repo || connection.selected_repo.toLowerCase() !== selectedRepo.toLowerCase()) {
    throw new Error("The selected GitHub repository could not be verified. No write was proposed.");
  }
  const credential = await resolveGithubConnectionCredential({
    installationId: connection.installation_id,
    encryptedOAuthToken: connection.access_token,
  });
  if (!credential) throw new Error("GitHub needs to be reconnected before repository writes can be proposed.");
  const response = await fetch("https://api.github.com/repos/" + selectedRepo, {
    headers: githubApiHeaders(credential.token),
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error("GitHub could not verify the repository default branch. File writes were blocked.");
  const repository = await response.json() as { default_branch?: string };
  if (!repository.default_branch) throw new Error("GitHub did not return the repository default branch. File writes were blocked.");
  return repository.default_branch;
}

function requiresFeatureBranch(toolName: string): boolean {
  const original = toolName.replace(/^github_mcp_/, "");
  return /^(create_or_update_file|push_files|delete_file|create_file|update_file|create_branch)$/i.test(original);
}

function validateWriteTarget(toolName: string, args: Record<string, unknown>, selectedRepo: string, defaultBranch: string) {
  const targetRepo = requestedRepository(args, selectedRepo);
  if (targetRepo.toLowerCase() !== selectedRepo.toLowerCase()) {
    throw new Error("GitHub MCP write actions are limited to the repository selected in KYVORIX Settings.");
  }
  const original = toolName.replace(/^github_mcp_/, "");
  if (/^(create_or_update_file|push_files|delete_file|create_file|update_file)$/i.test(original)) {
    const branch = typeof args.branch === "string" ? args.branch : typeof args.branch_name === "string" ? args.branch_name : "";
    const normalizedBranch = branch.trim().replace(/^refs\/heads\//i, "");
    if (!normalizedBranch) throw new Error("File writes must target an explicit non-default feature branch.");
    if (/^(main|master)$/i.test(normalizedBranch) || normalizedBranch.toLowerCase() === defaultBranch.toLowerCase()) {
      throw new Error("Direct file writes to the repository default branch are blocked. Create or select a feature branch first.");
    }
  }
  if (/^create_branch$/i.test(original)) {
    const branch = typeof args.branch === "string" ? args.branch : typeof args.branch_name === "string" ? args.branch_name : "";
    const normalizedBranch = branch.trim().replace(/^refs\/heads\//i, "");
    if (!normalizedBranch || /^(main|master)$/i.test(normalizedBranch) || normalizedBranch.toLowerCase() === defaultBranch.toLowerCase()) {
      throw new Error("Create a named feature branch; the repository default branch cannot be recreated.");
    }
  }
  if (/^issue_write$/i.test(original) && args.method !== "create") {
    throw new Error("The GitHub MCP issue_write tool is limited to issue creation in this workflow; issue updates are not enabled.");
  }
  return targetRepo;
}

function approvalSummary(toolName: string, repo: string, args: Record<string, unknown>): string {
  const safe = { ...args };
  for (const key of ["content", "file_content"]) {
    if (typeof safe[key] === "string") {
      const value = safe[key] as string;
      safe[key] = { characters: value.length, sha256: createHash("sha256").update(value).digest("hex"), preview: value.slice(0, 420) };
    }
  }
  if (Array.isArray(safe.files)) {
    safe.files = safe.files.slice(0, 20).map((item) => {
      if (!isRecord(item)) return item;
      const copy = { ...item };
      if (typeof copy.content === "string") {
        const value = copy.content;
        copy.content = { characters: value.length, sha256: createHash("sha256").update(value).digest("hex"), preview: value.slice(0, 180) };
      }
      return copy;
    });
  }
  return [
    "GitHub write approval required",
    "Repository: " + repo,
    "Operation: " + toolName.replace(/^github_mcp_/, ""),
    "Exact arguments (file contents are represented by length, hash and preview):",
    JSON.stringify(safe).slice(0, 1_300),
    "No GitHub changes have been made. Approval expires in 20 minutes.",
  ].join("\n").slice(0, 2_000);
}

export async function createGitHubMcpWriteApproval(userId: string, toolName: string, rawArgs: Record<string, unknown>) {
  if (!isMcpWriteToolName(toolName) || !isSupportedGitHubMcpWriteToolName(toolName)) throw new Error("This GitHub MCP write tool is not allow-listed.");
  const definitions = await getGitHubMcpToolDefinitions(userId);
  const definition = definitions.find((item) => item.name === toolName);
  if (!definition) throw new Error("This GitHub MCP write tool is not available for the connected account.");
  const validation = validateToolCall(definition, rawArgs);
  if (!validation.valid) throw new Error(validation.errors.slice(0, 5).join("; "));
  const admin = getSupabaseAdmin();
  const { data: connection, error: connectionError } = await admin.from("github_connections")
    .select("selected_repo").eq("user_id", userId).maybeSingle();
  if (connectionError || !connection?.selected_repo) throw new Error("No selected GitHub repository is connected.");
  const defaultBranch = requiresFeatureBranch(toolName) ? await getDefaultBranch(userId, connection.selected_repo) : "";
  const repo = validateWriteTarget(toolName, validation.args, connection.selected_repo, defaultBranch);
  const originalTool = toolName.replace(/^github_mcp_/, "");
  if (/^(create_or_update_file|create_file|update_file|push_files)$/i.test(originalTool)) {
    const fileChecks: Array<{ path: string; content: string }> = [];
    if (typeof validation.args.path === "string" && typeof validation.args.content === "string") {
      fileChecks.push({ path: validation.args.path, content: validation.args.content });
    }
    if (Array.isArray(validation.args.files)) {
      for (const entry of validation.args.files) {
        if (isRecord(entry) && typeof entry.path === "string" && typeof entry.content === "string") {
          fileChecks.push({ path: entry.path, content: entry.content });
        }
      }
    }
    for (const file of fileChecks) {
      const syntax = validateFileSyntax(file.path, file.content);
      const truncation = detectTruncationMarkers(file.content);
      const blockers = [...syntax.issues.filter((i) => i.severity === "error"), ...truncation];
      if (blockers.length > 0) {
        throw new Error(`File validation failed for ${file.path}: ${blockers.map((b) => b.message).join(" | ")}`);
      }
    }
  }
  if (Buffer.byteLength(stableJson(validation.args), "utf8") > 1_000_000) {
    throw new Error("This GitHub write proposal exceeds the 1 MB approval payload limit. Split it into smaller changes.");
  }
  // Added before the approval is stored, so the user sees the exact message and its hash covers it.
  if (/^(create_or_update_file|create_file|update_file|push_files|delete_file)$/i.test(originalTool) && typeof validation.args.message === "string") {
    validation.args.message = withKyvorixCoAuthor(validation.args.message);
  }
  const id = randomUUID();
  const now = new Date();
  const summary = approvalSummary(toolName, repo, validation.args);
  await admin.from("github_mcp_write_approvals")
    .update({ consumed_at: now.toISOString() }).eq("user_id", userId).is("consumed_at", null);
  const { error } = await admin.from("github_mcp_write_approvals").insert({
    id, user_id: userId, repo_full_name: repo, tool_name: toolName,
    arguments: validation.args,
    arguments_sha256: createHash("sha256").update(stableJson(validation.args)).digest("hex"),
    summary, created_at: now.toISOString(), expires_at: new Date(now.getTime() + 20 * 60_000).toISOString(),
  });
  if (error) {
    console.error("[github-mcp-approval:create]", error.message);
    throw new Error("Could not save the GitHub write approval request. No changes were made. Apply migration 025_github_mcp_write_approvals.sql and retry.");
  }
  return {
    ok: false,
    code: "approval_required",
    approval_id: id,
    summary,
    instruction: "Nothing has been changed. Show the exact summary to the user and ask for permission in chat. Only a clear yes in a later user message can execute this exact stored action.",
  };
}

export async function getPendingGitHubMcpWriteApproval(userId: string): Promise<PendingGitHubMcpWriteApproval | null> {
  const { data, error } = await getSupabaseAdmin().from("github_mcp_write_approvals")
    .select("id,user_id,repo_full_name,tool_name,arguments,arguments_sha256,summary,created_at,expires_at,consumed_at")
    .eq("user_id", userId).is("consumed_at", null).gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error || !data) return null;
  return data as PendingGitHubMcpWriteApproval;
}

export async function cancelPendingGitHubMcpWriteApprovals(userId: string): Promise<void> {
  await getSupabaseAdmin().from("github_mcp_write_approvals")
    .update({ consumed_at: new Date().toISOString() }).eq("user_id", userId).is("consumed_at", null);
}

async function verifyMergePreconditions(userId: string, args: Record<string, unknown>): Promise<string> {
  const rawNumber = [args.pullNumber, args.pull_number, args.pr_number, args.number].find((value) => typeof value === "number" || typeof value === "string");
  const pullNumber = Number(rawNumber);
  if (!Number.isInteger(pullNumber) || pullNumber < 1) throw new Error("A valid pull request number is required for merge.");
  const admin = getSupabaseAdmin();
  const { data: connection } = await admin.from("github_connections")
    .select("selected_repo,installation_id,access_token").eq("user_id", userId).maybeSingle();
  if (!connection?.selected_repo) throw new Error("GitHub is not connected to a selected repository.");
  const credential = await resolveGithubConnectionCredential({ installationId: connection.installation_id, encryptedOAuthToken: connection.access_token });
  if (!credential) throw new Error("GitHub needs to be reconnected before merging.");
  const base = "https://api.github.com/repos/" + connection.selected_repo;
  const headers = githubApiHeaders(credential.token);
  const pullResponse = await fetch(base + "/pulls/" + pullNumber, { headers, cache: "no-store", signal: AbortSignal.timeout(12_000) });
  if (!pullResponse.ok) throw new Error("GitHub could not verify this pull request before merge.");
  const pull = await pullResponse.json() as { state?: string; draft?: boolean; mergeable?: boolean | null; mergeable_state?: string; head?: { sha?: string } };
  if (pull.state !== "open" || pull.draft) throw new Error("Only an open, non-draft pull request can be merged.");
  if (pull.mergeable !== true || ["dirty", "blocked", "unknown", "unstable"].includes(String(pull.mergeable_state))) {
    throw new Error("GitHub has not confirmed this pull request is mergeable. Resolve conflicts or wait for GitHub's mergeability check.");
  }
  const sha = pull.head?.sha;
  if (!sha) throw new Error("GitHub did not return the pull request head SHA.");
  const [checksResponse, statusesResponse] = await Promise.all([
    fetch(base + "/commits/" + sha + "/check-runs?per_page=100", { headers: { ...headers, Accept: "application/vnd.github+json" }, cache: "no-store", signal: AbortSignal.timeout(12_000) }),
    fetch(base + "/commits/" + sha + "/status?per_page=100", { headers, cache: "no-store", signal: AbortSignal.timeout(12_000) }),
  ]);
  if (!checksResponse.ok || !statusesResponse.ok) throw new Error("GitHub checks could not be verified. Merge was blocked.");
  const checks = await checksResponse.json() as { total_count?: number; check_runs?: Array<{ name?: string; status?: string; conclusion?: string | null }> };
  const statuses = await statusesResponse.json() as { state?: string; total_count?: number; statuses?: Array<{ context?: string; state?: string }> };
  if (typeof checks.total_count === "number" && checks.total_count > (checks.check_runs ?? []).length) {
    throw new Error("Not all GitHub check runs could be verified. Merge was blocked.");
  }
  if (typeof statuses.total_count === "number" && statuses.total_count > (statuses.statuses ?? []).length) {
    throw new Error("Not all GitHub commit statuses could be verified. Merge was blocked.");
  }
  const badCheck = (checks.check_runs ?? []).find((check) => check.status !== "completed" || !["success", "neutral", "skipped"].includes(String(check.conclusion)));
  const badStatus = (statuses.statuses ?? []).find((status) => status.state !== "success");
  if (badCheck || badStatus || (statuses.statuses?.length && statuses.state !== "success")) {
    throw new Error("Required GitHub checks are pending or failing. Resolve them before requesting a merge.");
  }
  return sha;
}

export async function executeApprovedGitHubMcpWrite(input: {
  userId: string; approvalId: string; userMessage: string; turnStartedAt: number; signal?: AbortSignal;
}) {
  if (classifyApprovalReply(input.userMessage) !== "approve") throw new Error("A clear yes is required. No GitHub action was performed.");
  const admin = getSupabaseAdmin();
  const { data, error } = await admin.from("github_mcp_write_approvals")
    .select("id,user_id,repo_full_name,tool_name,arguments,arguments_sha256,summary,created_at,expires_at,consumed_at")
    .eq("id", input.approvalId).eq("user_id", input.userId).maybeSingle();
  if (error || !data) throw new Error("The GitHub write approval could not be found. Propose the action again.");
  const row = data as PendingGitHubMcpWriteApproval;
  if (row.consumed_at) throw new Error("This GitHub write approval was already used or cancelled.");
  if (Date.parse(row.expires_at) <= Date.now()) throw new Error("This GitHub write approval expired. Propose the action again.");
  if (!(Date.parse(row.created_at) < input.turnStartedAt)) throw new Error("The approval must be confirmed in a later chat turn.");
  if (!isRecord(row.arguments) || createHash("sha256").update(stableJson(row.arguments)).digest("hex") !== row.arguments_sha256) {
    throw new Error("The stored GitHub action failed its integrity check. Nothing was changed.");
  }
  const { data: connection } = await admin.from("github_connections").select("selected_repo")
    .eq("user_id", input.userId).maybeSingle();
  if (!connection?.selected_repo || connection.selected_repo.toLowerCase() !== row.repo_full_name.toLowerCase()) {
    throw new Error("The selected GitHub repository changed after approval. Propose the action again.");
  }
  const definitions = await getGitHubMcpToolDefinitions(input.userId);
  const definition = definitions.find((item) => item.name === row.tool_name);
  if (!definition || !isMcpWriteToolName(row.tool_name) || !isSupportedGitHubMcpWriteToolName(row.tool_name)) throw new Error("The approved GitHub tool is no longer available.");
  const validation = validateToolCall(definition, row.arguments);
  if (!validation.valid) throw new Error("The approved GitHub action no longer passes schema validation.");
  const defaultBranch = requiresFeatureBranch(row.tool_name) ? await getDefaultBranch(input.userId, row.repo_full_name) : "";
  validateWriteTarget(row.tool_name, validation.args, row.repo_full_name, defaultBranch);
  const executionArgs = { ...validation.args };
  if (/merge_pull_request/i.test(row.tool_name)) {
    const expectedHeadSha = await verifyMergePreconditions(input.userId, validation.args);
    if (!Object.prototype.hasOwnProperty.call(definition.parameters.properties ?? {}, "expectedHeadSha")) {
      throw new Error("The GitHub MCP merge tool does not support an expected head SHA; merge was blocked.");
    }
    executionArgs.expectedHeadSha = expectedHeadSha;
  }
  const { data: consumed, error: consumeError } = await admin.from("github_mcp_write_approvals")
    .update({ consumed_at: new Date().toISOString() }).eq("id", row.id).eq("user_id", input.userId)
    .is("consumed_at", null).select("id");
  if (consumeError || !Array.isArray(consumed) || consumed.length !== 1) throw new Error("This approval was already consumed. No action was performed.");
  return await callGitHubMcpTool(input.userId, row.tool_name, executionArgs, input.signal, true);
}
