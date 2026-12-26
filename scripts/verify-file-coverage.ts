import assert from "node:assert/strict";
import { coverageNotice, fileCoverage, fileReadBudget, fitReadResults, partiallyReadFiles, readProgressLine, sliceByLines, totalLineCount, type ExecutedRead } from "../lib/fileCoverage";

const text = Array.from({ length: 500 }, (_, i) => `const line${i + 1} = "value\t${i + 1}";`).join("\n") + "\n";
assert.equal(totalLineCount(text), 500);
assert.equal(totalLineCount("a\nb"), 2);
assert.equal(totalLineCount(""), 0);

// Chunks join back to the exact file, end on line boundaries and never exceed the encoded budget.
let offset = 0, joined = "", nextLine = 1;
const executed: ExecutedRead[] = [];
for (let guard = 0; guard < 100; guard += 1) {
  const chunk = sliceByLines(text, offset, 3_000);
  assert.ok(JSON.stringify(chunk.content).length - 2 <= 3_000);
  assert.equal(chunk.startLine, nextLine);
  assert.ok(chunk.content.endsWith("\n"));
  joined += chunk.content;
  nextLine = chunk.endLine + 1;
  executed.push({ name: "github_read_file", result: { repository: "o/r", path: "a.ts", ...chunk } });
  if (!chunk.hasMore) break;
  offset = chunk.nextOffset!;
}
assert.equal(joined, text);
assert.equal(nextLine, 501);
assert.equal(fileCoverage(executed)[0].complete, true);
assert.match(coverageNotice(executed), /a\.ts: fully read \(500 lines\)/);

// Only the first part read: the rest is named as unread.
const first = executed.slice(0, 1);
const partial = partiallyReadFiles(first)[0];
assert.equal(partial.complete, false);
assert.equal(partial.missing[0][1], 500);
assert.equal(partial.nextOffset, (first[0].result as { nextOffset: number }).nextOffset);
assert.match(coverageNotice(first), /PARTLY read.*NOT read: lines \d+-500/);

// A skipped middle chunk is a gap, even though the last chunk reached the end.
const gap = [executed[0], executed[executed.length - 1]];
assert.equal(fileCoverage(gap)[0].complete, false);
assert.equal(fileCoverage(gap)[0].missing.length, 1);

// A line longer than the budget is split, and reading continues.
const long = "x".repeat(10_000);
const piece = sliceByLines(long, 0, 1_000);
assert.equal(piece.content.length, 1_000);
assert.equal(piece.hasMore, true);
assert.equal(fileCoverage([{ name: "github_read_file", result: { repository: "o/r", path: "l", ...piece } }])[0].complete, false);

// Batch entries count; skipped files and cut or omitted text do not.
const batch: ExecutedRead[] = [{ name: "github_read_files", result: { repository: "o/r", files: [
  { path: "ok.ts", ...sliceByLines("a\nb\n", 0, 100) },
  { path: "skip.ts", skipped: true },
  { path: "cut.ts", ...sliceByLines("a\nb\n", 0, 100), truncated: true },
] } }];
assert.deepEqual(fileCoverage(batch).map((file) => file.complete), [true, false, false]);

// Over the prompt budget whole texts are dropped and then reported as unread.
const fitted = fitReadResults(executed, 5_000);
assert.ok(JSON.stringify(fitted.map((item) => item.result)).length < JSON.stringify(executed.map((item) => item.result)).length);
assert.equal(fileCoverage(fitted)[0].complete, false);
assert.equal(fitReadResults(executed, 1_000_000)[0], executed[0]);

assert.equal(fileReadBudget("groq", 14_000), 14_000);
assert.equal(fileReadBudget("gemini", 14_000), 48_000);
assert.equal(coverageNotice([{ name: "web_fetch_url", result: { content: "x" } }]), "");

assert.match(readProgressLine("github_read_file", executed[0].result)!, /^Read lines 1-\d+ of 500\.$/);
assert.equal(readProgressLine("github_read_files", batch[0].result), "Read 1 of 3 files fully, 2 not yet.");
assert.equal(readProgressLine("web_fetch_url", { content: "x" }), null);
assert.equal(readProgressLine("github_read_file", { ok: false, error: "x" }), null);

console.log("file coverage tests passed");
