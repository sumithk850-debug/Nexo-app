import ts from "typescript";

export type FileEditMode = "editing" | "creating" | "deleting";
export type FileEditSeverity = "error" | "warning";
export type FileEditStage =
  | "path"
  | "reconstruction"
  | "syntax"
  | "integrity"
  | "diff"
  | "anchor"
  | "roundtrip";

export interface FileEditIssue {
  stage: FileEditStage;
  severity: FileEditSeverity;
  code: string;
  message: string;
  line?: number;
}

export interface FileEditStats {
  originalBytes: number;
  updatedBytes: number;
  originalLines: number;
  updatedLines: number;
  addedLines: number;
  removedLines: number;
  hunkCount: number;
  hasChanges: boolean;
}

export interface SyntaxValidationResult {
  valid: boolean;
  language: string;
  issues: FileEditIssue[];
}

export interface IntegrityValidationResult {
  valid: boolean;
  missingSymbols: string[];
  missingJsonKeys: string[];
  issues: FileEditIssue[];
}

export interface UnifiedDiffValidationResult {
  valid: boolean;
  filePath: string | null;
  oldPath: string | null;
  newPath: string | null;
  hunkCount: number;
  issues: FileEditIssue[];
}

export interface FileEditPipelineInput {
  filePath: string;
  mode: FileEditMode;
  originalContent?: string;
  updatedContent?: string;
  rawDiff?: string;
  allowLargeDeletion?: boolean;
  contextLines?: number;
}

export interface FileEditPipelineResult {
  ok: boolean;
  readyToPush: boolean;
  filePath: string;
  mode: FileEditMode;
  language: string;
  normalizedOriginal: string;
  normalizedUpdated: string;
  diff: string;
  stats: FileEditStats;
  errors: FileEditIssue[];
  warnings: FileEditIssue[];
  issues: FileEditIssue[];
  stages: {
    path: boolean;
    reconstruction: boolean;
    syntax: boolean;
    integrity: boolean;
    diff: boolean;
    anchor: boolean;
    roundtrip: boolean;
  };
}

const MAX_LCS_CELLS = 250_000;

export function normalizeLineEndings(content: string): string {
  return content.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function isSafeRepoPath(filePath: string): boolean {
  if (!filePath || typeof filePath !== "string") return false;
  if (filePath.startsWith("/") || filePath.includes("\\") || filePath.includes("\0")) return false;
  const parts = filePath.split("/");
  return parts.every((part) => Boolean(part) && part !== "." && part !== "..");
}

export function normalizeGitDiffPath(filePath: string): string {
  return filePath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
}

export function detectFileLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".jsonc")) return "jsonc";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".tsx") || lower.endsWith(".jsx")) return "tsx";
  if (/\.(ts|mts|cts)$/.test(lower)) return "typescript";
  if (/\.(js|mjs|cjs)$/.test(lower)) return "javascript";
  if (/\.(css|scss|less)$/.test(lower)) return "css";
  if (/\.(html|htm|svg|xml)$/.test(lower)) return "markup";
  if (/\.(md|mdx)$/.test(lower)) return "markdown";
  if (/\.(yml|yaml)$/.test(lower)) return "yaml";
  return "text";
}

export function reassembleFileChunks(chunks: string[]): string {
  if (!Array.isArray(chunks) || chunks.length === 0) return "";
  return chunks.map((chunk) => (typeof chunk === "string" ? chunk : "")).join("");
}

const TRUNCATION_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /\/\/\s*\.\.\.\s*(?:existing|rest|unchanged|remaining|omitted|same|more|keep|other|previous|snip)/i, label: "comment truncation placeholder" },
  { pattern: /\/\*\s*\.\.\.\s*(?:existing|rest|unchanged|remaining|omitted|same|more|keep|other|previous|snip)?[\s\S]{0,40}\*\//i, label: "block comment truncation placeholder" },
  { pattern: /#\s*\.\.\.\s*(?:existing|rest|unchanged|remaining|omitted|same|more|keep|other|previous|snip)/i, label: "hash comment truncation placeholder" },
  { pattern: /<!--\s*\.\.\.\s*(?:existing|rest|unchanged|remaining|omitted|same|more|keep|other|previous|snip)?\s*-->/i, label: "HTML comment truncation placeholder" },
  { pattern: /\[\s*\.\.\.\s*(?:truncated|omitted|elided|rest of file|unchanged)\s*\]/i, label: "bracketed truncation placeholder" },
];

export function detectTruncationMarkers(updatedContent: string, originalContent = ""): FileEditIssue[] {
  const issues: FileEditIssue[] = [];
  const normalizedUpdated = normalizeLineEndings(updatedContent);
  const normalizedOriginal = normalizeLineEndings(originalContent);
  const lines = normalizedUpdated.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const { pattern, label } of TRUNCATION_PATTERNS) {
      if (pattern.test(line) && !normalizedOriginal.includes(line.trim())) {
        issues.push({
          stage: "reconstruction",
          severity: "error",
          code: "TRUNCATION_PLACEHOLDER",
          line: i + 1,
          message: `Detected newly introduced ${label} on line ${i + 1}: "${line.trim().slice(0, 80)}". Full file content is required.`,
        });
        break;
      }
    }
  }
  return issues;
}

function stripJsonComments(input: string): string {
  let out = "";
  let i = 0;
  let inString = false;
  let escape = false;
  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];
    if (inString) {
      out += ch;
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
      i++;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; i++; continue; }
    if (ch === "/" && next === "/") { while (i < input.length && input[i] !== "\n") i++; continue; }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        if (input[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function scanBalancedSyntax(content: string, language: string): FileEditIssue[] {
  const issues: FileEditIssue[] = [];
  const stack: Array<{ ch: string; line: number }> = [];
  const matchOpen: Record<string, string> = { "}": "{", ")": "(", "]": "[" };
  const allowTemplate = language === "typescript" || language === "javascript" || language === "tsx";
  const allowSingleLineComment = language !== "css" && language !== "markup";
  let line = 1, i = 0, stringStartLine = 1, blockCommentStartLine = 1;
  let inSingle = false, inDouble = false, inTemplate = false, inLineComment = false, inBlockComment = false, escape = false;
  while (i < content.length) {
    const ch = content[i];
    const next = content[i + 1];
    if (ch === "\n") {
      line++;
      if (inLineComment) { inLineComment = false; i++; continue; }
      if ((inSingle || inDouble) && !escape) {
        issues.push({ stage: "syntax", severity: "error", code: "UNCLOSED_STRING", line: stringStartLine, message: `Unclosed string literal starting on line ${stringStartLine}.` });
        inSingle = false; inDouble = false;
      }
    }
    if (inLineComment) { i++; continue; }
    if (inBlockComment) {
      if (ch === "*" && next === "/") { inBlockComment = false; i += 2; continue; }
      i++; continue;
    }
    if (inSingle || inDouble || inTemplate) {
      if (escape) { escape = false; i++; continue; }
      if (ch === "\\") { escape = true; i++; continue; }
      if (inSingle && ch === "'") inSingle = false;
      else if (inDouble && ch === '"') inDouble = false;
      else if (inTemplate && ch === "`") inTemplate = false;
      i++; continue;
    }
    if (allowSingleLineComment && ch === "/" && next === "/") { inLineComment = true; i += 2; continue; }
    if (ch === "/" && next === "*") { inBlockComment = true; blockCommentStartLine = line; i += 2; continue; }
    if (ch === "'") { inSingle = true; stringStartLine = line; i++; continue; }
    if (ch === '"') { inDouble = true; stringStartLine = line; i++; continue; }
    if (allowTemplate && ch === "`") { inTemplate = true; stringStartLine = line; i++; continue; }
    if (ch === "{" || ch === "(" || ch === "[") { stack.push({ ch, line }); }
    else if (ch === "}" || ch === ")" || ch === "]") {
      const top = stack.pop();
      if (!top || top.ch !== matchOpen[ch]) {
        issues.push({ stage: "syntax", severity: "error", code: "UNMATCHED_DELIMITER", line, message: `Unmatched '${ch}' on line ${line}${top ? ` (expected closing for '${top.ch}' from line ${top.line})` : ""}.` });
      }
    }
    i++;
  }
  if (inBlockComment) issues.push({ stage: "syntax", severity: "error", code: "UNCLOSED_COMMENT", line: blockCommentStartLine, message: `Unclosed block comment starting on line ${blockCommentStartLine}.` });
  if (inSingle || inDouble || inTemplate) issues.push({ stage: "syntax", severity: "error", code: "UNCLOSED_STRING", line: stringStartLine, message: `Unclosed string or template literal starting on line ${stringStartLine}.` });
  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    issues.push({ stage: "syntax", severity: "error", code: "UNCLOSED_DELIMITER", line: unclosed.line, message: `Unclosed '${unclosed.ch}' starting on line ${unclosed.line}.` });
  }
  return issues;
}

/** The real parser, so regex literals, nested templates and apostrophes in JSX text are read correctly. */
function parseScriptSyntax(filePath: string, content: string): FileEditIssue[] {
  if (/\.d\.[cm]?ts$/i.test(filePath)) return [];
  const { diagnostics } = ts.transpileModule(content, {
    fileName: filePath.toLowerCase(),
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.Preserve },
  });
  return (diagnostics ?? []).slice(0, 5).map((diagnostic) => {
    const line = diagnostic.file && diagnostic.start !== undefined
      ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1
      : undefined;
    return {
      stage: "syntax" as const,
      severity: "error" as const,
      code: "SYNTAX_ERROR",
      line,
      message: `${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}${line ? ` (line ${line})` : ""}`,
    };
  });
}

export function validateFileSyntax(filePath: string, content: string): SyntaxValidationResult {
  const language = detectFileLanguage(filePath);
  const issues: FileEditIssue[] = [];
  const normalized = normalizeLineEndings(content);
  if (content.includes("\0")) {
    issues.push({ stage: "syntax", severity: "error", code: "BINARY_NUL_BYTE", message: `File ${filePath} contains unexpected NUL bytes.` });
  }
  const lines = normalized.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/^<{7}(?:\s|$)/.test(lines[i]) || /^>{7}(?:\s|$)/.test(lines[i])) {
      issues.push({ stage: "syntax", severity: "error", code: "MERGE_CONFLICT_MARKER", line: i + 1, message: `Unresolved Git merge conflict marker found on line ${i + 1}.` });
    }
  }
  if (language === "json" || language === "jsonc") {
    // tsconfig, jsconfig and editor settings are allowed comments and trailing commas.
    const relaxed = language === "jsonc" || /(^|\/)(?:[tj]sconfig[^/]*\.json|\.vscode\/[^/]+\.json|devcontainer\.json)$/i.test(filePath);
    const failure = relaxed
      ? ts.parseConfigFileTextToJson(filePath, normalized).error
      : (() => { try { JSON.parse(normalized.replace(/^\uFEFF/, "")); } catch (error) { return error; } })();
    if (failure) {
      const reason = failure instanceof Error ? failure.message : "invalid syntax";
      issues.push({ stage: "syntax", severity: "error", code: "INVALID_JSON", message: `Invalid ${language.toUpperCase()} in ${filePath}: ${reason}` });
    }
  } else if (language === "typescript" || language === "javascript" || language === "tsx") {
    issues.push(...parseScriptSyntax(filePath, normalized));
  } else if (language === "css") {
    // SCSS and Less have line comments; URLs are removed first so "//" inside them is not taken for one.
    const css = /\.(scss|less)$/i.test(filePath) ? normalized.replace(/url\([^)\n]*\)/g, "url()").replace(/\/\/.*$/gm, "") : normalized;
    issues.push(...scanBalancedSyntax(css, language));
  } else if (language === "markup") {
    // Only an opening mark with nothing to close it; "-->" alone is ordinary text or script.
    const lastOpen = normalized.lastIndexOf("<!--");
    if (lastOpen >= 0 && normalized.indexOf("-->", lastOpen) < 0) {
      issues.push({ stage: "syntax", severity: "error", code: "UNCLOSED_HTML_COMMENT", message: `Unclosed HTML/XML comment in ${filePath}.` });
    }
  }
  return { valid: !issues.some((issue) => issue.severity === "error"), language, issues };
}

function extractCodeSymbols(content: string): string[] {
  const symbols = new Set<string>();
  const patterns: RegExp[] = [
    /^\s*import\s+[^;]*?from\s+["']([^"']+)["']/gm,
    /^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm,
    /^\s*(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm,
    /^\s*export\s+(?:default\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm,
    /^\s*export\s+(?:interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm,
    /^\s*export\s+const\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(content)) !== null) {
      if (match[1]) symbols.add(match[1]);
    }
  }
  return Array.from(symbols);
}

const CRITICAL_PACKAGE_JSON_KEYS = ["name", "scripts", "dependencies"];

export function validateFileIntegrity(
  filePath: string,
  originalContent: string,
  updatedContent: string,
  mode: FileEditMode,
  allowLargeDeletion = false
): IntegrityValidationResult {
  const issues: FileEditIssue[] = [];
  const missingSymbols: string[] = [];
  const missingJsonKeys: string[] = [];
  const language = detectFileLanguage(filePath);
  const origNorm = normalizeLineEndings(originalContent);
  const updNorm = normalizeLineEndings(updatedContent);
  if (mode === "deleting") return { valid: true, missingSymbols, missingJsonKeys, issues };
  if (mode === "editing" && origNorm.trim().length > 0 && updNorm.trim().length === 0) {
    issues.push({ stage: "integrity", severity: "error", code: "EMPTY_REPLACEMENT", message: `Updated content for ${filePath} is empty, which would wipe out the existing file.` });
    return { valid: false, missingSymbols, missingJsonKeys, issues };
  }
  issues.push(...detectTruncationMarkers(updNorm, origNorm));
  if (mode === "editing" && (language === "json" || language === "jsonc")) {
    try {
      const origObj = JSON.parse(language === "jsonc" ? stripJsonComments(origNorm) : origNorm) as unknown;
      const updObj = JSON.parse(language === "jsonc" ? stripJsonComments(updNorm) : updNorm) as unknown;
      if (origObj && typeof origObj === "object" && !Array.isArray(origObj) && updObj && typeof updObj === "object" && !Array.isArray(updObj)) {
        const origKeys = Object.keys(origObj as Record<string, unknown>);
        const updKeySet = new Set(Object.keys(updObj as Record<string, unknown>));
        for (const key of origKeys) if (!updKeySet.has(key)) missingJsonKeys.push(key);
        if (/(?:^|\/)package\.json$/i.test(filePath)) {
          const missingCritical = CRITICAL_PACKAGE_JSON_KEYS.filter((key) => key in (origObj as Record<string, unknown>) && !updKeySet.has(key));
          if (missingCritical.length > 0 && !allowLargeDeletion) {
            issues.push({ stage: "integrity", severity: "error", code: "MISSING_CRITICAL_JSON_KEYS", message: `Updated package.json is missing existing critical key(s): ${missingCritical.join(", ")}.` });
          }
        } else if (missingJsonKeys.length > 0) {
          issues.push({
            stage: "integrity",
            severity: missingJsonKeys.length >= Math.max(2, Math.ceil(origKeys.length * 0.5)) && !allowLargeDeletion ? "error" : "warning",
            code: "REMOVED_JSON_KEYS",
            message: `Top-level JSON key(s) removed from ${filePath}: ${missingJsonKeys.slice(0, 10).join(", ")}.`,
          });
        }
      }
    } catch { /* syntax validator reports JSON errors */ }
  }
  if (mode === "editing" && (language === "typescript" || language === "javascript" || language === "tsx")) {
    const origSymbols = extractCodeSymbols(origNorm);
    const updSymbols = new Set(extractCodeSymbols(updNorm));
    for (const sym of origSymbols) if (!updSymbols.has(sym)) missingSymbols.push(sym);
    const origLines = origNorm.split("\n").length;
    const updLines = updNorm.split("\n").length;
    const shrinkRatio = origLines > 0 ? (origLines - updLines) / origLines : 0;
    if (origLines >= 25 && shrinkRatio > 0.6 && missingSymbols.length >= 2 && !allowLargeDeletion) {
      issues.push({ stage: "integrity", severity: "error", code: "MASSIVE_CONTENT_DROP", message: `Updated ${filePath} shrank from ${origLines} to ${updLines} lines (${Math.round(shrinkRatio * 100)}% reduction) and dropped ${missingSymbols.length} symbol(s): ${missingSymbols.slice(0, 6).join(", ")}.` });
    } else if (missingSymbols.length > 0) {
      issues.push({ stage: "integrity", severity: "warning", code: "MISSING_SYMBOLS", message: `Existing import/declaration(s) not found in updated ${filePath}: ${missingSymbols.slice(0, 8).join(", ")}.` });
    }
  }
  return { valid: !issues.some((issue) => issue.severity === "error"), missingSymbols, missingJsonKeys, issues };
}

interface DiffOp { type: "equal" | "delete" | "insert"; line: string; }

function splitLinesForDiff(content: string): string[] {
  const norm = normalizeLineEndings(content);
  if (norm.length === 0) return [];
  const lines = norm.split("\n");
  if (norm.endsWith("\n")) lines.pop();
  return lines;
}

function computeLineOps(oldLines: string[], newLines: string[]): DiffOp[] {
  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) prefix++;
  let oldEnd = oldLines.length, newEnd = newLines.length;
  while (oldEnd > prefix && newEnd > prefix && oldLines[oldEnd - 1] === newLines[newEnd - 1]) { oldEnd--; newEnd--; }
  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i++) ops.push({ type: "equal", line: oldLines[i] });
  const midOld = oldLines.slice(prefix, oldEnd);
  const midNew = newLines.slice(prefix, newEnd);
  if (midOld.length === 0) { for (const line of midNew) ops.push({ type: "insert", line }); }
  else if (midNew.length === 0) { for (const line of midOld) ops.push({ type: "delete", line }); }
  else if (midOld.length * midNew.length <= MAX_LCS_CELLS) {
    const m = midOld.length, n = midNew.length;
    const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] = midOld[i] === midNew[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) { ops.push({ type: "equal", line: midOld[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ type: "delete", line: midOld[i++] }); }
      else { ops.push({ type: "insert", line: midNew[j++] }); }
    }
    while (i < m) ops.push({ type: "delete", line: midOld[i++] });
    while (j < n) ops.push({ type: "insert", line: midNew[j++] });
  } else {
    for (const line of midOld) ops.push({ type: "delete", line });
    for (const line of midNew) ops.push({ type: "insert", line });
  }
  for (let i = oldEnd; i < oldLines.length; i++) ops.push({ type: "equal", line: oldLines[i] });
  return ops;
}

export function generateUnifiedDiff(
  filePath: string,
  originalContent: string,
  updatedContent: string,
  options: { mode?: FileEditMode; contextLines?: number } = {}
): string {
  const safePath = normalizeGitDiffPath(filePath);
  const mode: FileEditMode = options.mode ?? "editing";
  const contextLines = Math.max(0, options.contextLines ?? 3);
  const oldLines = mode === "creating" ? [] : splitLinesForDiff(originalContent);
  const newLines = mode === "deleting" ? [] : splitLinesForDiff(updatedContent);
  const ops = computeLineOps(oldLines, newLines);
  const headerLines = [
    `diff --git a/${safePath} b/${safePath}`,
    mode === "creating" ? `new file mode 100644` : mode === "deleting" ? `deleted file mode 100644` : null,
    `--- ${mode === "creating" ? "/dev/null" : `a/${safePath}`}`,
    `+++ ${mode === "deleting" ? "/dev/null" : `b/${safePath}`}`,
  ].filter((line): line is string => line !== null);
  const changeIndices: number[] = [];
  for (let i = 0; i < ops.length; i++) if (ops[i].type !== "equal") changeIndices.push(i);
  if (changeIndices.length === 0) return "";
  const ranges: Array<{ start: number; end: number }> = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length, idx + contextLines + 1);
    const prev = ranges[ranges.length - 1];
    if (prev && start <= prev.end) prev.end = Math.max(prev.end, end);
    else ranges.push({ start, end });
  }
  const oldPosBefore: number[] = new Array(ops.length + 1);
  const newPosBefore: number[] = new Array(ops.length + 1);
  let oldCursor = 1, newCursor = 1;
  for (let i = 0; i < ops.length; i++) {
    oldPosBefore[i] = oldCursor;
    newPosBefore[i] = newCursor;
    if (ops[i].type !== "insert") oldCursor++;
    if (ops[i].type !== "delete") newCursor++;
  }
  oldPosBefore[ops.length] = oldCursor;
  newPosBefore[ops.length] = newCursor;
  const hunkLines: string[] = [];
  for (const range of ranges) {
    const slice = ops.slice(range.start, range.end);
    const oldCount = slice.filter((op) => op.type !== "insert").length;
    const newCount = slice.filter((op) => op.type !== "delete").length;
    const oldStart = oldCount === 0 ? Math.max(0, oldPosBefore[range.start] - 1) : oldPosBefore[range.start];
    const newStart = newCount === 0 ? Math.max(0, newPosBefore[range.start] - 1) : newPosBefore[range.start];
    hunkLines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const op of slice) hunkLines.push((op.type === "equal" ? " " : op.type === "delete" ? "-" : "+") + op.line);
  }
  return [...headerLines, ...hunkLines].join("\n") + "\n";
}

export function validateUnifiedDiff(diffText: string, expectedFilePath?: string): UnifiedDiffValidationResult {
  const issues: FileEditIssue[] = [];
  const normalized = normalizeLineEndings(diffText);
  if (!normalized.trim()) return { valid: true, filePath: expectedFilePath ?? null, oldPath: null, newPath: null, hunkCount: 0, issues };
  const lines = normalized.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  let headerPath: string | null = null, oldPath: string | null = null, newPath: string | null = null, hunkCount = 0, i = 0;
  // Header lines only: inside a hunk, a removed "- a/..." list item looks the same as a broken header.
  for (let idx = 0; idx < lines.length && !lines[idx].startsWith("@@ "); idx++) {
    const line = lines[idx];
    if (/^--\s+a\//.test(line)) issues.push({ stage: "anchor", severity: "error", code: "MALFORMED_OLD_HEADER", line: idx + 1, message: `Malformed diff header anchor on line ${idx + 1}: "${line}". Expected "--- a/..." instead of "-- a/...".` });
    if (/^\+\+\s+b\//.test(line)) issues.push({ stage: "anchor", severity: "error", code: "MALFORMED_NEW_HEADER", line: idx + 1, message: `Malformed diff header anchor on line ${idx + 1}: "${line}". Expected "+++ b/..." instead of "++ b/...".` });
  }
  const diffGitMatch = /^diff --git a\/(.+) b\/(.+)$/.exec(lines[i] ?? "");
  if (!diffGitMatch) issues.push({ stage: "anchor", severity: "error", code: "MISSING_DIFF_GIT_HEADER", line: 1, message: `Missing or invalid "diff --git a/<path> b/<path>" header.` });
  else {
    headerPath = diffGitMatch[2];
    if (diffGitMatch[1] !== diffGitMatch[2]) issues.push({ stage: "anchor", severity: "error", code: "MISMATCHED_DIFF_GIT_PATHS", line: 1, message: `Mismatched paths in diff --git header.` });
    i++;
  }
  while (i < lines.length && /^(?:new file mode|deleted file mode|index |old mode|new mode)/.test(lines[i])) i++;
  const oldMatch = /^---\s+(?:a\/(.+)|(\/dev\/null))$/.exec(lines[i] ?? "");
  if (!oldMatch) issues.push({ stage: "anchor", severity: "error", code: "INVALID_OLD_HEADER", line: i + 1, message: `Missing or malformed "--- a/<path>" header on line ${i + 1}.` });
  else { oldPath = oldMatch[2] ?? oldMatch[1]; i++; }
  const newMatch = /^\+\+\+\s+(?:b\/(.+)|(\/dev\/null))$/.exec(lines[i] ?? "");
  if (!newMatch) issues.push({ stage: "anchor", severity: "error", code: "INVALID_NEW_HEADER", line: i + 1, message: `Missing or malformed "+++ b/<path>" header on line ${i + 1}.` });
  else { newPath = newMatch[2] ?? newMatch[1]; i++; }
  if (expectedFilePath) {
    const exp = normalizeGitDiffPath(expectedFilePath);
    if (headerPath && headerPath !== exp) issues.push({ stage: "anchor", severity: "error", code: "UNEXPECTED_HEADER_PATH", message: `Diff header path "${headerPath}" does not match "${exp}".` });
    if (oldPath && oldPath !== "/dev/null" && oldPath !== exp) issues.push({ stage: "anchor", severity: "error", code: "UNEXPECTED_OLD_PATH", message: `Diff "---" path "${oldPath}" does not match "${exp}".` });
    if (newPath && newPath !== "/dev/null" && newPath !== exp) issues.push({ stage: "anchor", severity: "error", code: "UNEXPECTED_NEW_PATH", message: `Diff "+++" path "${newPath}" does not match "${exp}".` });
  }
  while (i < lines.length) {
    const hunkMatch = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[i]);
    if (!hunkMatch) { issues.push({ stage: "diff", severity: "error", code: "INVALID_HUNK_HEADER", line: i + 1, message: `Invalid hunk header on line ${i + 1}.` }); break; }
    hunkCount++;
    const declaredOld = hunkMatch[2] !== undefined ? Number(hunkMatch[2]) : 1;
    const declaredNew = hunkMatch[4] !== undefined ? Number(hunkMatch[4]) : 1;
    i++;
    let actualOld = 0, actualNew = 0;
    while (i < lines.length && !lines[i].startsWith("@@ ")) {
      const bodyLine = lines[i];
      if (bodyLine.startsWith(" ")) { actualOld++; actualNew++; }
      else if (bodyLine.startsWith("-")) actualOld++;
      else if (bodyLine.startsWith("+")) actualNew++;
      else if (!bodyLine.startsWith("\\ No newline")) issues.push({ stage: "diff", severity: "error", code: "INVALID_HUNK_LINE", line: i + 1, message: `Unexpected line prefix inside hunk on line ${i + 1}.` });
      i++;
    }
    if (actualOld !== declaredOld || actualNew !== declaredNew) {
      issues.push({ stage: "diff", severity: "error", code: "HUNK_COUNT_MISMATCH", message: `Hunk #${hunkCount} mismatch: declared (-${declaredOld}, +${declaredNew}) vs actual (-${actualOld}, +${actualNew}).` });
    }
  }
  return { valid: !issues.some((issue) => issue.severity === "error"), filePath: headerPath, oldPath, newPath, hunkCount, issues };
}

export function applyUnifiedDiff(originalContent: string, diffText: string): { ok: boolean; content?: string; error?: string } {
  const validation = validateUnifiedDiff(diffText);
  if (!validation.valid) return { ok: false, error: validation.issues.map((i) => i.message).join("; ") };
  const normalizedDiff = normalizeLineEndings(diffText);
  if (!normalizedDiff.trim()) return { ok: true, content: normalizeLineEndings(originalContent) };
  const diffLines = normalizedDiff.split("\n");
  if (diffLines[diffLines.length - 1] === "") diffLines.pop();
  const sourceLines = splitLinesForDiff(originalContent);
  const result: string[] = [];
  let sourceIndex = 0, i = 0;
  while (i < diffLines.length && !diffLines[i].startsWith("@@ ")) i++;
  while (i < diffLines.length) {
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(diffLines[i]);
    if (!match) return { ok: false, error: `Invalid hunk header: ${diffLines[i]}` };
    const oldStart = Number(match[1]);
    const oldCount = match[2] !== undefined ? Number(match[2]) : 1;
    const targetStart = oldCount === 0 ? oldStart : Math.max(0, oldStart - 1);
    if (targetStart < sourceIndex || targetStart > sourceLines.length) return { ok: false, error: `Hunk target line ${oldStart} is out of bounds.` };
    while (sourceIndex < targetStart) result.push(sourceLines[sourceIndex++]);
    i++;
    while (i < diffLines.length && !diffLines[i].startsWith("@@ ")) {
      const line = diffLines[i];
      const prefix = line[0], body = line.slice(1);
      if (prefix === " ") {
        if (sourceLines[sourceIndex] !== body) return { ok: false, error: `Context mismatch at line ${sourceIndex + 1}.` };
        result.push(sourceLines[sourceIndex++]);
      } else if (prefix === "-") {
        if (sourceLines[sourceIndex] !== body) return { ok: false, error: `Delete anchor mismatch at line ${sourceIndex + 1}.` };
        sourceIndex++;
      } else if (prefix === "+") result.push(body);
      i++;
    }
  }
  while (sourceIndex < sourceLines.length) result.push(sourceLines[sourceIndex++]);
  return { ok: true, content: result.length > 0 ? result.join("\n") + "\n" : "" };
}

export function runFileEditPipeline(input: FileEditPipelineInput): FileEditPipelineResult {
  const safePath = normalizeGitDiffPath(input.filePath);
  const mode = input.mode;
  const language = detectFileLanguage(safePath);
  const normalizedOriginal = normalizeLineEndings(input.originalContent ?? "");
  let normalizedUpdated = mode === "deleting" ? "" : normalizeLineEndings(input.updatedContent ?? "");
  const issues: FileEditIssue[] = [];
  const stages = { path: true, reconstruction: true, syntax: true, integrity: true, diff: true, anchor: true, roundtrip: true };
  if (!isSafeRepoPath(safePath)) {
    stages.path = false;
    issues.push({ stage: "path", severity: "error", code: "UNSAFE_PATH", message: `Unsafe repository file path: "${input.filePath}".` });
  }
  if (input.rawDiff) {
    if (mode !== "editing") {
      stages.reconstruction = false;
      issues.push({ stage: "reconstruction", severity: "error", code: "PATCH_MODE_MISMATCH", message: "Unified patches are supported only for edits to existing files." });
    } else {
      const rawDiffValidation = validateUnifiedDiff(input.rawDiff, safePath);
      if (!rawDiffValidation.valid) {
        stages.anchor = false;
        stages.reconstruction = false;
        issues.push(...rawDiffValidation.issues);
      } else {
        const reconstructed = applyUnifiedDiff(normalizedOriginal, input.rawDiff);
        if (!reconstructed.ok || typeof reconstructed.content !== "string") {
          stages.reconstruction = false;
          issues.push({ stage: "reconstruction", severity: "error", code: "PATCH_RECONSTRUCTION_FAILED", message: reconstructed.error ?? `Could not reconstruct ${safePath} from the supplied unified diff.` });
        } else {
          normalizedUpdated = normalizeLineEndings(reconstructed.content);
        }
      }
    }
  }
  if (mode !== "deleting") {
    const syntax = validateFileSyntax(safePath, normalizedUpdated);
    if (!syntax.valid) stages.syntax = false;
    issues.push(...syntax.issues);
    const integrity = validateFileIntegrity(safePath, normalizedOriginal, normalizedUpdated, mode, input.allowLargeDeletion === true);
    if (integrity.issues.some((x) => x.stage === "reconstruction" && x.severity === "error")) stages.reconstruction = false;
    if (!integrity.valid) stages.integrity = false;
    issues.push(...integrity.issues);
  }
  const diff = generateUnifiedDiff(safePath, normalizedOriginal, normalizedUpdated, { mode, contextLines: input.contextLines });
  const diffValidation = validateUnifiedDiff(diff, safePath);
  if (!diffValidation.valid) {
    stages.diff = false;
    if (diffValidation.issues.some((x) => x.stage === "anchor")) stages.anchor = false;
    issues.push(...diffValidation.issues);
  }
  if (diff && stages.diff && stages.anchor) {
    const applied = applyUnifiedDiff(normalizedOriginal, diff);
    const expectedTail = mode === "deleting" ? "" : splitLinesForDiff(normalizedUpdated).length > 0 ? splitLinesForDiff(normalizedUpdated).join("\n") + "\n" : "";
    if (!applied.ok || applied.content !== expectedTail) {
      stages.roundtrip = false;
      issues.push({ stage: "roundtrip", severity: "error", code: "ROUNDTRIP_VERIFY_FAILED", message: applied.error ?? `Generated diff for ${safePath} did not reproduce the full updated file.` });
    }
  }
  const diffLines = diff ? diff.split("\n") : [];
  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");
  return {
    ok: errors.length === 0,
    readyToPush: errors.length === 0,
    filePath: safePath,
    mode,
    language,
    normalizedOriginal,
    normalizedUpdated,
    diff,
    stats: {
      originalBytes: utf8ByteLength(normalizedOriginal),
      updatedBytes: utf8ByteLength(normalizedUpdated),
      originalLines: splitLinesForDiff(normalizedOriginal).length,
      updatedLines: splitLinesForDiff(normalizedUpdated).length,
      addedLines: diffLines.filter((l) => l.startsWith("+") && !l.startsWith("+++ ")).length,
      removedLines: diffLines.filter((l) => l.startsWith("-") && !l.startsWith("--- ")).length,
      hunkCount: diffValidation.hunkCount,
      hasChanges: diff.length > 0,
    },
    errors,
    warnings,
    issues,
    stages,
  };
}
