/**
 * Line-tracked file reading. A file is served in chunks that end on line boundaries, and the server (not the
 * model) keeps the account of which lines were actually delivered, so a partly read file is never presented
 * as fully read.
 */

export interface FileChunk {
  content: string;
  startOffset: number;
  endOffset: number;
  totalChars: number;
  startLine: number;
  endLine: number;
  totalLines: number;
  hasMore: boolean;
  nextOffset?: number;
}

const escapedLength = (text: string): number => JSON.stringify(text).length - 2;

function countNewlines(text: string, end: number): number {
  let count = 0;
  for (let at = text.indexOf("\n"); at !== -1 && at < end; at = text.indexOf("\n", at + 1)) count += 1;
  return count;
}

export function totalLineCount(text: string): number {
  if (!text) return 0;
  return countNewlines(text, text.length) + (text.endsWith("\n") ? 0 : 1);
}

/** The next chunk from `offset`, at most `maxEscapedChars` once JSON-encoded, so it is never cut again later. */
export function sliceByLines(text: string, offset: number, maxEscapedChars: number): FileChunk {
  const start = Math.max(0, Math.min(Math.floor(offset) || 0, text.length));
  const limit = Math.max(1, Math.floor(maxEscapedChars));
  let end = Math.min(text.length, start + limit);
  for (let size = escapedLength(text.slice(start, end)); size > limit && end - start > 1; size = escapedLength(text.slice(start, end))) {
    end = start + Math.max(1, Math.min(end - start - 1, Math.floor((end - start) * (limit / size))));
  }
  if (end < text.length) {
    const lineEnd = text.lastIndexOf("\n", end - 1);
    // A single line longer than the whole chunk has to be split in the middle.
    if (lineEnd >= start) end = lineEnd + 1;
  }
  const startLine = text ? countNewlines(text, start) + 1 : 0;
  const content = text.slice(start, end);
  const endLine = content ? startLine + countNewlines(content, content.length) - (content.endsWith("\n") ? 1 : 0) : startLine;
  const hasMore = end < text.length;
  return {
    content, startOffset: start, endOffset: end, totalChars: text.length,
    startLine, endLine, totalLines: totalLineCount(text),
    hasMore, ...(hasMore ? { nextOffset: end } : {}),
  };
}

export interface ExecutedRead { name: string; args?: unknown; result: unknown }

export interface FileCoverage {
  repository: string;
  path: string;
  totalLines: number;
  totalChars: number;
  /** Merged line ranges that were delivered. */
  read: Array<[number, number]>;
  /** Line ranges that were never delivered. */
  missing: Array<[number, number]>;
  complete: boolean;
  nextOffset?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Coverage of every file whose text came back from github_read_file / github_read_files. */
export function fileCoverage(executed: ReadonlyArray<ExecutedRead>): FileCoverage[] {
  const files = new Map<string, { repository: string; path: string; totalLines: number; totalChars: number; chunks: Array<Record<string, number>> }>();
  const add = (repository: string, entry: unknown) => {
    if (!isRecord(entry) || typeof entry.path !== "string") return;
    const key = repository + "\n" + entry.path;
    const file = files.get(key) ?? { repository, path: entry.path, totalLines: 0, totalChars: 0, chunks: [] };
    files.set(key, file);
    const startOffset = num(entry.startOffset), endOffset = num(entry.endOffset), startLine = num(entry.startLine), endLine = num(entry.endLine);
    if (typeof entry.content !== "string" || entry.truncated === true || startOffset === null || endOffset === null || startLine === null || endLine === null) return;
    file.totalLines = num(entry.totalLines) ?? file.totalLines;
    file.totalChars = num(entry.totalChars) ?? file.totalChars;
    file.chunks.push({ startOffset, endOffset, startLine, endLine });
  };
  for (const item of executed) {
    if (!isRecord(item.result)) continue;
    const repository = typeof item.result.repository === "string" ? item.result.repository : "";
    if (item.name === "github_read_file") add(repository, item.result);
    else if (item.name === "github_read_files" && Array.isArray(item.result.files)) for (const entry of item.result.files) add(repository, entry);
  }
  return [...files.values()].map((file) => {
    const chunks = file.chunks.sort((a, b) => a.startOffset - b.startOffset);
    const read: Array<[number, number]> = [];
    const missing: Array<[number, number]> = [];
    let offset = 0, nextLine = 1;
    let gapAt: number | undefined;
    for (const chunk of chunks) {
      if (chunk.startOffset > offset) {
        gapAt ??= offset;
        if (chunk.startLine > nextLine) missing.push([nextLine, chunk.startLine - 1]);
      }
      const last = read[read.length - 1];
      if (last && chunk.startLine <= last[1] + 1) last[1] = Math.max(last[1], chunk.endLine);
      else if (chunk.endLine > 0) read.push([chunk.startLine, chunk.endLine]);
      offset = Math.max(offset, chunk.endOffset);
      nextLine = Math.max(nextLine, chunk.endLine + 1);
    }
    const reachedEnd = chunks.length > 0 && offset >= file.totalChars;
    if (!reachedEnd) {
      gapAt ??= offset;
      if (file.totalLines >= nextLine) missing.push([nextLine, file.totalLines]);
    }
    const complete = reachedEnd && gapAt === undefined;
    return {
      repository: file.repository, path: file.path, totalLines: file.totalLines, totalChars: file.totalChars,
      read, missing, complete, ...(!complete ? { nextOffset: gapAt ?? 0 } : {}),
    };
  });
}

const ranges = (list: Array<[number, number]>) => list.map(([a, b]) => (a === b ? String(a) : a + "-" + b)).join(", ");

export function partiallyReadFiles(executed: ReadonlyArray<ExecutedRead>): FileCoverage[] {
  return fileCoverage(executed).filter((file) => !file.complete);
}

/** Server-written account of what was read, placed after the tool results. */
export function coverageNotice(executed: ReadonlyArray<ExecutedRead>): string {
  const files = fileCoverage(executed);
  if (!files.length) return "";
  const lines = files.map((file) => {
    const label = (file.repository ? file.repository + "/" : "") + file.path;
    if (file.complete) return "- " + label + ": fully read (" + file.totalLines + " lines)";
    if (!file.read.length) return "- " + label + ": NOT READ";
    return "- " + label + ": PARTLY read, lines " + ranges(file.read) + " of " + file.totalLines + (file.missing.length ? "; NOT read: lines " + ranges(file.missing) : "; the last line was cut");
  });
  const done = files.filter((file) => file.complete).length;
  return "\n\nFILE COVERAGE (counted by the server, " + done + " of " + files.length + " files fully read):\n" + lines.join("\n")
    + "\nDescribe only the lines that were read. Never say a partly read or unread file was fully read, reviewed or checked; name what is still unread.";
}

/**
 * Keeps the serialized results inside the prompt budget by dropping whole file texts (latest first) instead of
 * cutting the JSON, so the coverage count matches what the model actually receives.
 */
export function fitReadResults<T extends ExecutedRead>(executed: ReadonlyArray<T>, maxChars: number): T[] {
  const fitted = [...executed];
  let size = fitted.reduce((sum, item) => sum + (JSON.stringify(item.result)?.length ?? 0), 0);
  const omit = (entry: Record<string, unknown>) => {
    const { content, ...rest } = entry;
    size -= JSON.stringify(content).length;
    return { ...rest, truncated: true, omitted: "Left out to fit the size limit; this part is NOT available." };
  };
  for (let index = fitted.length - 1; index >= 0 && size > maxChars; index -= 1) {
    const item = fitted[index];
    if (!isRecord(item.result)) continue;
    if (item.name === "github_read_file" && typeof item.result.content === "string") {
      fitted[index] = { ...item, result: omit(item.result) };
    } else if (item.name === "github_read_files" && Array.isArray(item.result.files)) {
      const files = [...item.result.files];
      for (let at = files.length - 1; at >= 0 && size > maxChars; at -= 1) {
        const entry = files[at];
        if (isRecord(entry) && typeof entry.content === "string") files[at] = omit(entry);
      }
      fitted[index] = { ...item, result: { ...item.result, files } };
    }
  }
  return fitted;
}

/** How much file text one tool round may carry, by provider: small for tight free rate limits. */
export function fileReadBudget(provider: string, capabilityChars: number): number {
  if (provider === "gemini") return Math.max(capabilityChars, 48_000);
  if (provider === "openrouter") return Math.max(capabilityChars, 24_000);
  return capabilityChars;
}

/** One short timeline line saying how much of the file(s) a read delivered; null for any other result. */
export function readProgressLine(name: string, result: unknown): string | null {
  if (!isRecord(result) || result.ok === false) return null;
  const files = fileCoverage([{ name, result }]);
  if (!files.length) return null;
  if (name === "github_read_file") {
    const { startLine, endLine, totalLines } = result;
    return result.truncated === true ? null : "Read lines " + String(startLine) + "-" + String(endLine) + " of " + String(totalLines) + ".";
  }
  const full = files.filter((file) => file.complete).length;
  const partly = files.filter((file) => !file.complete && file.read.length).length;
  const unread = files.length - full - partly;
  return "Read " + full + " of " + files.length + " files fully" + (partly ? ", " + partly + " partly" : "") + (unread ? ", " + unread + " not yet" : "") + ".";
}

export function partialReadReminder(files: FileCoverage[]): string {
  return "These files are only partly read:\n" + files.slice(0, 8).map((file) => "- " + file.path + " (continue with github_read_file offset " + file.nextOffset + ")").join("\n")
    + "\nIf the request needs the whole file, call the read tool now. If the part already read is enough, reply without calling a tool.";
}
