// KYVORIX AI — Pure targeted-patch & supervision engine for GitHub file edits.
// Builds on top of lib/fileEditEngine.ts without replacing it: converts small,
// unambiguous SEARCH/REPLACE edit blocks (or unified diffs) into complete,
// syntax/integrity/roundtrip-verified files so the model never has to rewrite
// large existing files just to change a few lines.
// Zero "server-only" or "@/" imports so server routes and Node verification scripts share one contract.

import {
  normalizeGitDiffPath,
  normalizeLineEndings,
  isSafeRepoPath,
  runFileEditPipeline,
  utf8ByteLength,
  type FileEditIssue,
  type FileEditMode,
  type FileEditPipelineResult,
} from "./fileEditEngine";

export type EditStrategy = "targeted_edits" | "unified_diff" | "full_content" | "create" | "delete";

export interface TargetedEditOperation {
  search: string;
  replace: string;
  /** Optional 1-based selector when an identical snippet legitimately occurs more than once. */
  occurrence?: number;
  /** Must be true to delete a matched block with an empty replacement. */
  allowEmptyReplace?: boolean;
}

export interface SupervisedFileIssue extends FileEditIssue {
  editIndex?: number;
  hint?: string;
}

export interface SuperviseFileChangeInput {
  filePath: string;
  mode: FileEditMode;
  originalContent?: string;
  updatedContent?: string;
  rawDiff?: string;
  edits?: TargetedEditOperation[];
  rawEditBlock?: string;
  expectedBlobSha?: string;
  actualBlobSha?: string;
  allowLargeDeletion?: boolean;
  contextLines?: number;
}

export interface SupervisedFileChangeResult {
  ok: boolean;
  readyToPush: boolean;
  filePath: string;
  mode: FileEditMode;
  strategyUsed: EditStrategy;
  expectedBlobSha?: string;
  actualBlobSha?: string;
  appliedEditCount: number;
  normalizedUpdated: string;
  diff: string;
  pipeline: FileEditPipelineResult | null;
  errors: SupervisedFileIssue[];
  warnings: SupervisedFileIssue[];
  stats: {
    originalBytes: number;
    updatedBytes: number;
    originalLines: number;
    updatedLines: number;
    addedLines: number;
    removedLines: number;
    hunkCount: number;
    hasChanges: boolean;
  };
}

export const MAX_PATCH_BYTES = 5 * 1024 * 1024;
export const MAX_EDITS_PER_FILE = 40;

const SEARCH_START = "<<<<<<< SEARCH";
const SEARCH_DIVIDER = "=======";
const SEARCH_END = ">>>>>>> REPLACE";

function countLines(text: string): number {
  if (!text) return 0;
  const normalized = normalizeLineEndings(text);
  const parts = normalized.split("\n");
  if (parts[parts.length - 1] === "") parts.pop();
  return parts.length;
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

function formatSnippetPreview(text: string, maxLen = 140): string {
  const flat = text.replace(/\r?\n/g, "\\n").trim();
  return flat.length > maxLen ? flat.slice(0, maxLen) + "..." : flat;
}

/**
 * Finds the best approximate line number for a failed SEARCH anchor using token overlap
 * so the model can re-read the right part of the file instead of guessing.
 */
function findClosestLineHint(original: string, search: string): { line: number; preview: string } | null {
  const origLines = original.split("\n");
  const searchLines = search.split("\n").map((l) => l.trim()).filter(Boolean);
  if (searchLines.length === 0 || origLines.length === 0) return null;
  const anchorLine = searchLines[0];
  const anchorTokens = anchorLine.toLowerCase().split(/[^a-z0-9_]+/).filter((t) => t.length >= 2);
  if (anchorTokens.length === 0) return null;

  let bestScore = 0;
  let bestIdx = -1;
  for (let i = 0; i < origLines.length; i += 1) {
    const candidate = origLines[i].trim();
    if (!candidate) continue;
    const lower = candidate.toLowerCase();
    let score = 0;
    for (const tok of anchorTokens) {
      if (lower.includes(tok)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  if (bestIdx < 0 || bestScore < Math.max(1, Math.ceil(anchorTokens.length * 0.4))) return null;
  return {
    line: bestIdx + 1,
    preview: formatSnippetPreview(origLines.slice(bestIdx, Math.min(origLines.length, bestIdx + 3)).join("\n")),
  };
}

/**
 * Finds all exact occurrence offsets of needle in haystack (non-overlapping).
 */
function findAllExactMatches(haystack: string, needle: string): number[] {
  const hits: number[] = [];
  if (!needle) return hits;
  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, pos);
    if (idx < 0) break;
    hits.push(idx);
    pos = idx + needle.length;
  }
  return hits;
}

/**
 * Fallback matcher that ignores only trailing spaces/tabs per line (never changing
 * indentation or line content). Returns exact start/end character ranges in haystack.
 */
function findTrailingWhitespaceMatches(
  haystack: string,
  needle: string,
): Array<{ start: number; end: number; line: number }> {
  const hayLines = haystack.split("\n");
  const needleLines = needle.split("\n");
  if (needleLines[needleLines.length - 1] === "" && needleLines.length > 1) {
    needleLines.pop();
  }
  if (needleLines.length === 0 || needleLines.length > hayLines.length) return [];

  const normNeedle = needleLines.map((l) => l.replace(/[ \t]+$/g, ""));
  const normHay = hayLines.map((l) => l.replace(/[ \t]+$/g, ""));

  const offsets: number[] = [];
  let cursor = 0;
  for (const line of hayLines) {
    offsets.push(cursor);
    cursor += line.length + 1;
  }

  const hits: Array<{ start: number; end: number; line: number }> = [];
  for (let i = 0; i <= normHay.length - normNeedle.length; i += 1) {
    let matched = true;
    for (let j = 0; j < normNeedle.length; j += 1) {
      if (normHay[i + j] !== normNeedle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      const lastIdx = i + normNeedle.length - 1;
      const start = offsets[i];
      const end = offsets[lastIdx] + hayLines[lastIdx].length;
      hits.push({ start, end, line: i + 1 });
      i += normNeedle.length - 1;
    }
  }
  return hits;
}

/**
 * Parses one or more SEARCH/REPLACE blocks formatted as:
 *   <<<<<<< SEARCH
 *   old lines
 *   =======
 *   new lines
 *   >>>>>>> REPLACE
 */
export function parseSearchReplaceBlocks(rawBlock: string): {
  ok: boolean;
  edits: TargetedEditOperation[];
  issues: SupervisedFileIssue[];
} {
  const text = normalizeLineEndings(rawBlock ?? "");
  const edits: TargetedEditOperation[] = [];
  const issues: SupervisedFileIssue[] = [];
  if (!text.trim()) {
    issues.push({
      stage: "reconstruction",
      severity: "error",
      code: "EMPTY_EDIT_BLOCK",
      message: "Edit block is empty.",
      hint: "Provide at least one <<<<<<< SEARCH / ======= / >>>>>>> REPLACE block.",
    });
    return { ok: false, edits, issues };
  }

  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }
    if (trimmed !== SEARCH_START) {
      issues.push({
        stage: "anchor",
        severity: "error",
        code: "MALFORMED_EDIT_BLOCK",
        line: i + 1,
        message: `Expected "${SEARCH_START}" at line ${i + 1}, got "${trimmed.slice(0, 60)}".`,
        hint: "Wrap each targeted edit in <<<<<<< SEARCH, =======, and >>>>>>> REPLACE markers.",
      });
      return { ok: false, edits, issues };
    }

    const searchStartLine = i + 2;
    i += 1;
    const searchLines: string[] = [];
    while (i < lines.length && lines[i].trim() !== SEARCH_DIVIDER) {
      searchLines.push(lines[i]);
      i += 1;
    }
    if (i >= lines.length) {
      issues.push({
        stage: "anchor",
        severity: "error",
        code: "MALFORMED_EDIT_BLOCK",
        line: searchStartLine,
        message: `Missing "${SEARCH_DIVIDER}" divider in SEARCH/REPLACE block starting near line ${searchStartLine}.`,
      });
      return { ok: false, edits, issues };
    }

    i += 1; // skip =======
    const replaceLines: string[] = [];
    while (i < lines.length && lines[i].trim() !== SEARCH_END) {
      replaceLines.push(lines[i]);
      i += 1;
    }
    if (i >= lines.length) {
      issues.push({
        stage: "anchor",
        severity: "error",
        code: "MALFORMED_EDIT_BLOCK",
        line: searchStartLine,
        message: `Missing "${SEARCH_END}" terminator in SEARCH/REPLACE block starting near line ${searchStartLine}.`,
      });
      return { ok: false, edits, issues };
    }
    i += 1; // skip >>>>>>> REPLACE

    const search = searchLines.join("\n");
    const replace = replaceLines.join("\n");
    edits.push({
      search,
      replace,
      ...(replace.length === 0 ? { allowEmptyReplace: true } : {}),
    });
  }

  if (edits.length === 0) {
    issues.push({
      stage: "reconstruction",
      severity: "error",
      code: "EMPTY_EDIT_BLOCK",
      message: "No SEARCH/REPLACE blocks were found.",
    });
  }
  if (edits.length > MAX_EDITS_PER_FILE) {
    issues.push({
      stage: "reconstruction",
      severity: "error",
      code: "TOO_MANY_EDITS",
      message: `Too many edit blocks (${edits.length}); maximum per file is ${MAX_EDITS_PER_FILE}.`,
      hint: "Consolidate adjacent edits into fewer clean blocks.",
    });
  }
  return { ok: issues.length === 0, edits, issues };
}

/**
 * Applies targeted SEARCH/REPLACE operations strictly and unambiguously onto normalized text.
 * Rejects empty anchors, ambiguous matches (without explicit occurrence), stale anchors, and no-ops.
 */
export function applyTargetedEdits(
  originalContent: string,
  edits: TargetedEditOperation[],
): {
  ok: boolean;
  content: string;
  appliedCount: number;
  issues: SupervisedFileIssue[];
} {
  let current = normalizeLineEndings(originalContent ?? "");
  const issues: SupervisedFileIssue[] = [];
  let appliedCount = 0;

  if (!Array.isArray(edits) || edits.length === 0) {
    issues.push({
      stage: "reconstruction",
      severity: "error",
      code: "EMPTY_EDIT_BLOCK",
      message: "At least one targeted edit operation is required.",
    });
    return { ok: false, content: current, appliedCount: 0, issues };
  }
  if (edits.length > MAX_EDITS_PER_FILE) {
    issues.push({
      stage: "reconstruction",
      severity: "error",
      code: "TOO_MANY_EDITS",
      message: `Too many edit operations (${edits.length}); maximum per file is ${MAX_EDITS_PER_FILE}.`,
    });
    return { ok: false, content: current, appliedCount: 0, issues };
  }

  for (let idx = 0; idx < edits.length; idx += 1) {
    const op = edits[idx];
    const search = normalizeLineEndings(typeof op?.search === "string" ? op.search : "");
    const replace = normalizeLineEndings(typeof op?.replace === "string" ? op.replace : "");

    if (!search.trim()) {
      issues.push({
        stage: "anchor",
        severity: "error",
        code: "EMPTY_SEARCH_ANCHOR",
        editIndex: idx,
        message: `Edit #${idx + 1} has an empty SEARCH anchor.`,
        hint: "Include the exact existing lines to replace (plus 2-3 lines of context if needed).",
      });
      return { ok: false, content: current, appliedCount, issues };
    }
    if (replace === "" && !op?.allowEmptyReplace) {
      issues.push({
        stage: "reconstruction",
        severity: "error",
        code: "EMPTY_REPLACE_BLOCKED",
        editIndex: idx,
        message: `Edit #${idx + 1} would delete the matched block without allowEmptyReplace=true.`,
        hint: "Set allowEmptyReplace: true only when intentionally deleting those lines.",
      });
      return { ok: false, content: current, appliedCount, issues };
    }
    if (search === replace) {
      issues.push({
        stage: "reconstruction",
        severity: "error",
        code: "EMPTY_NOOP_EDIT",
        editIndex: idx,
        message: `Edit #${idx + 1} makes no change (SEARCH and REPLACE are identical).`,
        hint: "Remove redundant no-op edits or supply the actual updated lines.",
      });
      return { ok: false, content: current, appliedCount, issues };
    }

    const exactHits = findAllExactMatches(current, search);
    let range: { start: number; end: number } | null = null;
    if (exactHits.length > 0) {
      if (exactHits.length > 1) {
        if (typeof op.occurrence === "number" && Number.isInteger(op.occurrence) && op.occurrence >= 1 && op.occurrence <= exactHits.length) {
          const start = exactHits[op.occurrence - 1];
          range = { start, end: start + search.length };
        } else {
          const linesList = exactHits.slice(0, 5).map((pos) => lineNumberAt(current, pos)).join(", ");
          issues.push({
            stage: "anchor",
            severity: "error",
            code: "AMBIGUOUS_ANCHOR",
            editIndex: idx,
            line: lineNumberAt(current, exactHits[0]),
            message: `Edit #${idx + 1} SEARCH anchor matched ${exactHits.length} locations (lines: ${linesList}).`,
            hint: "Add 2-4 unique surrounding context lines above/below the anchor, or specify occurrence (1-based).",
          });
          return { ok: false, content: current, appliedCount, issues };
        }
      } else {
        range = { start: exactHits[0], end: exactHits[0] + search.length };
      }
    } else {
      const wsHits = findTrailingWhitespaceMatches(current, search);
      if (wsHits.length === 1) {
        range = { start: wsHits[0].start, end: wsHits[0].end };
      } else if (wsHits.length > 1) {
        if (typeof op.occurrence === "number" && Number.isInteger(op.occurrence) && op.occurrence >= 1 && op.occurrence <= wsHits.length) {
          range = { start: wsHits[op.occurrence - 1].start, end: wsHits[op.occurrence - 1].end };
        } else {
          const linesList = wsHits.slice(0, 5).map((h) => h.line).join(", ");
          issues.push({
            stage: "anchor",
            severity: "error",
            code: "AMBIGUOUS_ANCHOR",
            editIndex: idx,
            line: wsHits[0].line,
            message: `Edit #${idx + 1} SEARCH anchor matched ${wsHits.length} locations after trailing-whitespace normalization (lines: ${linesList}).`,
            hint: "Include more unique surrounding context lines so exactly one location matches.",
          });
          return { ok: false, content: current, appliedCount, issues };
        }
      }
    }

    if (!range) {
      const hintInfo = findClosestLineHint(current, search);
      issues.push({
        stage: "anchor",
        severity: "error",
        code: "STALE_ANCHOR",
        editIndex: idx,
        ...(hintInfo ? { line: hintInfo.line } : {}),
        message: hintInfo
          ? `Edit #${idx + 1} SEARCH anchor was not found. Closest match is near line ${hintInfo.line}: "${hintInfo.preview}".`
          : `Edit #${idx + 1} SEARCH anchor was not found in the latest repository file.`,
        hint: "Re-read the relevant line range with github_read_file (using offset if needed) and copy the exact lines verbatim.",
      });
      return { ok: false, content: current, appliedCount, issues };
    }

    // Preserve a trailing newline match when fallback line matching omits the newline at EOF.
    const replaceText = current[range.end] === "\n" && replace.endsWith("\n") && !search.endsWith("\n")
      ? replace.slice(0, -1)
      : replace;
    current = current.slice(0, range.start) + replaceText + current.slice(range.end);
    appliedCount += 1;
  }

  return { ok: true, content: current, appliedCount, issues };
}

function emptyFailure(
  filePath: string,
  mode: FileEditMode,
  strategyUsed: EditStrategy,
  originalContent: string,
  errors: SupervisedFileIssue[],
  expectedBlobSha?: string,
  actualBlobSha?: string,
): SupervisedFileChangeResult {
  const normOrig = normalizeLineEndings(originalContent);
  return {
    ok: false,
    readyToPush: false,
    filePath,
    mode,
    strategyUsed,
    expectedBlobSha,
    actualBlobSha,
    appliedEditCount: 0,
    normalizedUpdated: "",
    diff: "",
    pipeline: null,
    errors,
    warnings: [],
    stats: {
      originalBytes: utf8ByteLength(normOrig),
      updatedBytes: 0,
      originalLines: countLines(normOrig),
      updatedLines: 0,
      addedLines: 0,
      removedLines: 0,
      hunkCount: 0,
      hasChanges: false,
    },
  };
}

function withHint(issue: FileEditIssue): SupervisedFileIssue {
  if (issue.code === "HUNK_CONTEXT_MISMATCH" || issue.code === "PATCH_RECONSTRUCTION_FAILED" || issue.code === "INVALID_HUNK_HEADER") {
    return {
      ...issue,
      hint: "Prefer targeted <<<<<<< SEARCH / ======= / >>>>>>> REPLACE blocks instead of hand-counted unified diff headers, or re-read the latest file.",
    };
  }
  if (issue.code === "SYNTAX_ERROR") {
    return { ...issue, hint: "Fix the reported syntax error and re-submit only the affected edit." };
  }
  if (issue.code === "TRUNCATION_MARKER") {
    return {
      ...issue,
      code: "TRUNCATION_DETECTED",
      hint: "Never emit ellipsis placeholders like '...existing code...'. Send a minimal targeted edit instead of rewriting the whole file.",
    };
  }
  return issue;
}

/**
 * Authoritative supervision wrapper over runFileEditPipeline.
 * Supports targeted SEARCH/REPLACE edits, raw unified diffs, full-file replacements,
 * file creation, and deletion — always producing a verified full file + auto-generated diff.
 */
export function superviseFileChange(input: SuperviseFileChangeInput): SupervisedFileChangeResult {
  const safePath = normalizeGitDiffPath(input.filePath);
  const mode = input.mode;
  const originalContent = normalizeLineEndings(input.originalContent ?? "");
  const hasEditsArray = Array.isArray(input.edits) && input.edits.length > 0;
  const hasRawEditBlock = typeof input.rawEditBlock === "string" && input.rawEditBlock.trim().length > 0;
  const hasRawDiff = typeof input.rawDiff === "string" && input.rawDiff.trim().length > 0;
  const hasFullContent = typeof input.updatedContent === "string" && input.updatedContent.length > 0;

  const strategyUsed: EditStrategy =
    mode === "deleting"
      ? "delete"
      : mode === "creating"
        ? "create"
        : hasEditsArray || hasRawEditBlock
          ? "targeted_edits"
          : hasRawDiff
            ? "unified_diff"
            : "full_content";

  if (!isSafeRepoPath(safePath)) {
    return emptyFailure(safePath, mode, strategyUsed, originalContent, [
      {
        stage: "path",
        severity: "error",
        code: "UNSAFE_PATH",
        message: `Unsafe repository file path: "${input.filePath}".`,
        hint: "Use a clean repository-relative path without leading '/', '..', or backslashes.",
      },
    ], input.expectedBlobSha, input.actualBlobSha);
  }

  // Freshness check: catch stale edits when the file moved on GitHub after it was read.
  if (
    mode !== "creating" &&
    input.expectedBlobSha &&
    input.actualBlobSha &&
    input.expectedBlobSha.trim().toLowerCase() !== input.actualBlobSha.trim().toLowerCase()
  ) {
    return emptyFailure(safePath, mode, strategyUsed, originalContent, [
      {
        stage: "anchor",
        severity: "error",
        code: "SHA_CONFLICT",
        message: `File "${safePath}" changed on GitHub since it was read (expected ${input.expectedBlobSha.slice(0, 8)}, current ${input.actualBlobSha.slice(0, 8)}).`,
        hint: "Re-read the latest file content and rebase your targeted edit against the current snapshot.",
      },
    ], input.expectedBlobSha, input.actualBlobSha);
  }

  // Reject conflicting edit payloads (prevents silent double-application).
  const editSourceCount = (hasEditsArray ? 1 : 0) + (hasRawEditBlock ? 1 : 0) + (hasRawDiff ? 1 : 0);
  if (mode === "editing" && (editSourceCount > 1 || (editSourceCount > 0 && hasFullContent))) {
    return emptyFailure(safePath, mode, strategyUsed, originalContent, [
      {
        stage: "reconstruction",
        severity: "error",
        code: "MIXED_EDIT_INPUTS",
        message: "Provide exactly one edit input: targeted edits, a rawEditBlock, a rawDiff, or full updatedContent.",
      },
    ], input.expectedBlobSha, input.actualBlobSha);
  }
  if (mode !== "editing" && (hasEditsArray || hasRawEditBlock || hasRawDiff)) {
    return emptyFailure(safePath, mode, strategyUsed, originalContent, [
      {
        stage: "reconstruction",
        severity: "error",
        code: "PATCH_MODE_MISMATCH",
        message: "Targeted edits and unified diffs are supported only when editing an existing file.",
      },
    ], input.expectedBlobSha, input.actualBlobSha);
  }

  // Bounded input byte guard.
  const payloadBytes = hasRawEditBlock
    ? utf8ByteLength(input.rawEditBlock!)
    : hasRawDiff
      ? utf8ByteLength(input.rawDiff!)
      : hasEditsArray
        ? utf8ByteLength(JSON.stringify(input.edits))
        : utf8ByteLength(input.updatedContent ?? "");
  if (mode !== "deleting" && payloadBytes > MAX_PATCH_BYTES) {
    return emptyFailure(safePath, mode, strategyUsed, originalContent, [
      {
        stage: "reconstruction",
        severity: "error",
        code: "OVERSIZED_EDIT",
        message: `Edit payload for "${safePath}" exceeds the ${MAX_PATCH_BYTES}-byte limit.`,
        hint: "Send smaller targeted SEARCH/REPLACE edits instead of the entire file.",
      },
    ], input.expectedBlobSha, input.actualBlobSha);
  }

  let updatedContent = mode === "deleting" ? "" : normalizeLineEndings(input.updatedContent ?? "");
  let rawDiffToPipeline: string | undefined = hasRawDiff ? input.rawDiff : undefined;
  let appliedEditCount = 0;

  if (mode === "editing" && (hasEditsArray || hasRawEditBlock)) {
    let ops: TargetedEditOperation[] = [];
    if (hasRawEditBlock) {
      const parsed = parseSearchReplaceBlocks(input.rawEditBlock!);
      if (!parsed.ok) {
        return emptyFailure(safePath, mode, strategyUsed, originalContent, parsed.issues, input.expectedBlobSha, input.actualBlobSha);
      }
      ops = parsed.edits;
    } else {
      ops = input.edits!;
    }
    const applied = applyTargetedEdits(originalContent, ops);
    if (!applied.ok) {
      return emptyFailure(safePath, mode, strategyUsed, originalContent, applied.issues, input.expectedBlobSha, input.actualBlobSha);
    }
    updatedContent = applied.content;
    appliedEditCount = applied.appliedCount;
    rawDiffToPipeline = undefined;
  }

  const pipeline = runFileEditPipeline({
    filePath: safePath,
    mode,
    originalContent,
    updatedContent,
    rawDiff: rawDiffToPipeline,
    allowLargeDeletion: input.allowLargeDeletion,
    contextLines: input.contextLines,
  });

  const errors: SupervisedFileIssue[] = pipeline.errors.map(withHint);
  const warnings: SupervisedFileIssue[] = pipeline.warnings.map(withHint);

  // Flag empty no-op edits cleanly so the server doesn't create bogus proposals.
  if (mode === "editing" && pipeline.readyToPush && !pipeline.stats.hasChanges) {
    errors.push({
      stage: "reconstruction",
      severity: "error",
      code: "EMPTY_NOOP_EDIT",
      message: `Edit for "${safePath}" produced no net change against the repository file.`,
      hint: "Verify your change actually modifies at least one line.",
    });
  }

  // Warn when a full-content rewrite replaces almost all of a large existing file.
  if (
    strategyUsed === "full_content" &&
    pipeline.stats.originalLines >= 150 &&
    pipeline.stats.removedLines > Math.floor(pipeline.stats.originalLines * 0.7)
  ) {
    warnings.push({
      stage: "integrity",
      severity: "warning",
      code: "OVERSIZED_EDIT",
      message: `Full-file rewrite touched ${pipeline.stats.removedLines}/${pipeline.stats.originalLines} lines of "${safePath}".`,
      hint: "Prefer targeted SEARCH/REPLACE edits for large existing files.",
    });
  }

  return {
    ok: errors.length === 0,
    readyToPush: errors.length === 0,
    filePath: pipeline.filePath,
    mode: pipeline.mode,
    strategyUsed,
    expectedBlobSha: input.expectedBlobSha,
    actualBlobSha: input.actualBlobSha,
    appliedEditCount,
    normalizedUpdated: pipeline.normalizedUpdated,
    diff: pipeline.diff,
    pipeline,
    errors,
    warnings,
    stats: pipeline.stats,
  };
}
