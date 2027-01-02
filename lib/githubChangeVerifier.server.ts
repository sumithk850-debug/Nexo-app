import "server-only";

import {
  superviseFileChange,
  type EditStrategy,
  type SupervisedFileIssue,
  type TargetedEditOperation,
} from "@/lib/githubEditGuard";
import type { FileEditMode } from "@/lib/fileEditEngine";

export interface ProposalFileInput {
  filePath: string;
  content: string;
  type: FileEditMode;
  rawDiff?: string;
  rawEditBlock?: string;
  edits?: TargetedEditOperation[];
  expectedBlobSha?: string;
  allowLargeDeletion?: boolean;
}

export interface ReconstructedProposalFile {
  filePath: string;
  content: string;
  type: FileEditMode;
}

export interface VerifiedFileSummary {
  filePath: string;
  mode: FileEditMode;
  strategyUsed: EditStrategy;
  blobSha?: string;
  appliedEditCount: number;
  hunkCount: number;
  addedLines: number;
  removedLines: number;
  warnings: SupervisedFileIssue[];
  diffPreview?: string;
}

export interface VerificationFailure {
  filePath: string;
  code: string;
  errors: SupervisedFileIssue[];
  suggestedPaths?: string[];
  currentBlobSha?: string;
}

export interface VerifyProposalResult {
  ok: boolean;
  status: number;
  error?: string;
  baseCommitSha?: string;
  baseTreeSha?: string;
  defaultBranch?: string;
  files?: ReconstructedProposalFile[];
  validationSummary?: VerifiedFileSummary[];
  validationFailures?: VerificationFailure[];
}

export type GitHubFetchFn = (url: string, init?: RequestInit) => Promise<{ response: Response; text: string }>;

const MAX_DIFF_PREVIEW_CHARS = 2_400;

function decodeBase64Blob(rawText: string): string | null {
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

/**
 * Finds up to 3 close repository paths when a proposed file path does not exist
 * (exact basename match or case-insensitive substring match).
 */
export function suggestSimilarRepoPaths(requestedPath: string, existingPaths: Iterable<string>): string[] {
  const lowerReq = requestedPath.toLowerCase();
  const baseName = lowerReq.split("/").pop() ?? lowerReq;
  const exactBase: string[] = [];
  const partial: string[] = [];
  for (const path of existingPaths) {
    const lower = path.toLowerCase();
    const pBase = lower.split("/").pop() ?? lower;
    if (pBase === baseName && path !== requestedPath) {
      exactBase.push(path);
    } else if (baseName.length >= 4 && lower.includes(baseName.replace(/\.[^.]+$/, ""))) {
      partial.push(path);
    }
    if (exactBase.length >= 3) break;
  }
  return [...exactBase, ...partial].slice(0, 3);
}

/**
 * Read-only server-side supervisor for GitHub file proposals.
 * Verifies repository tree paths, blob SHA freshness, and reconstructs the single
 * authoritative full file content from targeted SEARCH/REPLACE edits, unified diffs,
 * or new-file bodies through lib/githubEditGuard.ts + lib/fileEditEngine.ts.
 * Never writes to GitHub directly.
 */
export async function verifyAndReconstructProposalFiles(input: {
  apiBase: string;
  defaultBranch: string;
  files: ProposalFileInput[];
  ghFetch: GitHubFetchFn;
  decodeBlob?: (rawText: string) => string | null;
}): Promise<VerifyProposalResult> {
  const { apiBase, defaultBranch, files, ghFetch } = input;
  const decodeBlob = input.decodeBlob ?? decodeBase64Blob;

  const branch = encodeURIComponent(defaultBranch);
  const ref = await ghFetch(`${apiBase}/git/ref/heads/${branch}`);
  if (!ref.response.ok) return { ok: false, status: 409, error: "The repository branch could not be read." };
  const baseCommitSha = (JSON.parse(ref.text) as { object?: { sha?: string } }).object?.sha;
  if (!baseCommitSha) return { ok: false, status: 409, error: "GitHub did not return the current branch commit." };

  const commit = await ghFetch(`${apiBase}/git/commits/${baseCommitSha}`);
  if (!commit.response.ok) return { ok: false, status: 409, error: "The repository base commit could not be read." };
  const baseTreeSha = (JSON.parse(commit.text) as { tree?: { sha?: string } }).tree?.sha;
  if (!baseTreeSha) return { ok: false, status: 409, error: "GitHub did not return the current repository tree." };

  const tree = await ghFetch(`${apiBase}/git/trees/${baseTreeSha}?recursive=1`);
  if (!tree.response.ok) return { ok: false, status: 409, error: "The repository tree could not be verified." };
  const treeData = JSON.parse(tree.text) as { truncated?: boolean; tree?: Array<{ path: string; type: string; sha: string }> };
  if (treeData.truncated || !Array.isArray(treeData.tree)) {
    return { ok: false, status: 409, error: "The repository is too large to verify safely." };
  }

  const existing = new Map(treeData.tree.filter((entry) => entry.type === "blob").map((entry) => [entry.path, entry.sha]));
  const pathFailures: VerificationFailure[] = [];

  for (const file of files) {
    if ((file.type === "editing" || file.type === "deleting") && !existing.has(file.filePath)) {
      const suggestedPaths = suggestSimilarRepoPaths(file.filePath, existing.keys());
      pathFailures.push({
        filePath: file.filePath,
        code: "PATH_NOT_FOUND",
        suggestedPaths,
        errors: [
          {
            stage: "path",
            severity: "error",
            code: "PATH_NOT_FOUND",
            message: `File does not exist in the repository: ${file.filePath}`,
            hint: suggestedPaths.length > 0
              ? `Did you mean: ${suggestedPaths.join(", ")}? Verify the exact path with github_list_files.`
              : "Verify the exact file path with github_list_files before editing.",
          },
        ],
      });
    }
    if (file.type === "creating" && existing.has(file.filePath)) {
      pathFailures.push({
        filePath: file.filePath,
        code: "PATH_ALREADY_EXISTS",
        currentBlobSha: existing.get(file.filePath),
        errors: [
          {
            stage: "path",
            severity: "error",
            code: "PATH_ALREADY_EXISTS",
            message: `File already exists: ${file.filePath}`,
            hint: "Use mode \"editing\" with a targeted SEARCH/REPLACE edit or unified diff instead of creating a duplicate.",
          },
        ],
      });
    }
  }

  if (pathFailures.length > 0) {
    const first = pathFailures[0];
    return {
      ok: false,
      status: 409,
      error: first.errors[0]?.message ?? "Repository file verification failed.",
      validationFailures: pathFailures,
    };
  }

  const reconstructedFiles: ReconstructedProposalFile[] = [];
  const validationSummary: VerifiedFileSummary[] = [];
  const validationFailures: VerificationFailure[] = [];

  for (const file of files) {
    let originalContent = "";
    const actualBlobSha = existing.get(file.filePath);

    if (file.type === "editing" || file.type === "deleting") {
      if (actualBlobSha) {
        // Check SHA conflict before spending a blob fetch.
        if (file.expectedBlobSha && file.expectedBlobSha.trim().toLowerCase() !== actualBlobSha.toLowerCase()) {
          validationFailures.push({
            filePath: file.filePath,
            code: "SHA_CONFLICT",
            currentBlobSha: actualBlobSha,
            errors: [
              {
                stage: "anchor",
                severity: "error",
                code: "SHA_CONFLICT",
                message: `File "${file.filePath}" changed on GitHub since it was read (expected ${file.expectedBlobSha.slice(0, 8)}, current ${actualBlobSha.slice(0, 8)}).`,
                hint: "Re-read the latest file content and rebase your targeted edit.",
              },
            ],
          });
          continue;
        }
        const blob = await ghFetch(`${apiBase}/git/blobs/${actualBlobSha}`);
        if (!blob.response.ok) {
          return { ok: false, status: 409, error: `Could not read original file for validation: ${file.filePath}` };
        }
        const decoded = decodeBlob(blob.text);
        if (decoded === null) {
          return { ok: false, status: 409, error: `Could not decode original file content for validation: ${file.filePath}` };
        }
        originalContent = decoded;
      }
    }

    const supervised = superviseFileChange({
      filePath: file.filePath,
      mode: file.type,
      originalContent,
      updatedContent: file.content,
      rawDiff: file.rawDiff,
      rawEditBlock: file.rawEditBlock,
      edits: file.edits,
      expectedBlobSha: file.expectedBlobSha,
      actualBlobSha,
      allowLargeDeletion: file.allowLargeDeletion,
    });

    if (!supervised.readyToPush) {
      validationFailures.push({
        filePath: file.filePath,
        code: supervised.errors[0]?.code ?? "VALIDATION_FAILED",
        currentBlobSha: actualBlobSha,
        errors: supervised.errors,
      });
      continue;
    }

    // Persist ONLY the reconstructed complete file content.
    // Original patch / edit blocks are never forwarded to /api/github/commit.
    reconstructedFiles.push({
      filePath: file.filePath,
      content: supervised.normalizedUpdated,
      type: file.type,
    });
    validationSummary.push({
      filePath: file.filePath,
      mode: file.type,
      strategyUsed: supervised.strategyUsed,
      blobSha: actualBlobSha,
      appliedEditCount: supervised.appliedEditCount,
      hunkCount: supervised.stats.hunkCount,
      addedLines: supervised.stats.addedLines,
      removedLines: supervised.stats.removedLines,
      warnings: supervised.warnings,
      ...(supervised.diff
        ? { diffPreview: supervised.diff.slice(0, MAX_DIFF_PREVIEW_CHARS) }
        : {}),
    });
  }

  if (validationFailures.length > 0) {
    const summary = validationFailures
      .slice(0, 3)
      .map((failure) => `${failure.filePath}: ${failure.errors[0]?.message ?? "invalid"}`)
      .join(" | ");
    return {
      ok: false,
      status: 422,
      error: `Full-file validation failed. No proposal was saved. ${summary}`,
      validationFailures,
    };
  }

  return {
    ok: true,
    status: 201,
    baseCommitSha,
    baseTreeSha,
    defaultBranch,
    files: reconstructedFiles,
    validationSummary,
  };
}
