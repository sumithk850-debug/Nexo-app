import assert from "node:assert/strict";
import {
  applyTargetedEdits,
  parseSearchReplaceBlocks,
  superviseFileChange,
} from "../lib/githubEditGuard";
import { parseCraftResponse } from "../lib/craftParser";

// 1. Parse valid single and multi SEARCH/REPLACE blocks.
const rawMulti = [
  "<<<<<<< SEARCH",
  "export const A = 1;",
  "=======",
  "export const A = 2;",
  ">>>>>>> REPLACE",
  "",
  "<<<<<<< SEARCH",
  "export const B = 10;",
  "=======",
  "export const B = 20;",
  ">>>>>>> REPLACE",
].join("\n");
const parsed = parseSearchReplaceBlocks(rawMulti);
assert.equal(parsed.ok, true);
assert.equal(parsed.edits.length, 2);

// 2. Malformed block rejected loudly.
const malformed = parseSearchReplaceBlocks("<<<<<<< SEARCH\nconst x = 1;\n>>>>>>> REPLACE");
assert.equal(malformed.ok, false);
assert.equal(malformed.issues[0]?.code, "MALFORMED_EDIT_BLOCK");

// 3. Apply targeted edit cleanly onto a large file -> reconstructs exact full file + diff.
const bigLines = Array.from({ length: 220 }, (_, i) => `export const item${i} = ${i};`);
const originalBig = bigLines.join("\n") + "\n";
const res = superviseFileChange({
  filePath: "src/constants.ts",
  mode: "editing",
  originalContent: originalBig,
  rawEditBlock: [
    "<<<<<<< SEARCH",
    "export const item150 = 150;",
    "export const item151 = 151;",
    "=======",
    "export const item150 = 1500;",
    "export const item151 = 151;",
    ">>>>>>> REPLACE",
  ].join("\n"),
});
assert.equal(res.readyToPush, true, JSON.stringify(res.errors));
assert.equal(res.strategyUsed, "targeted_edits");
assert.equal(res.appliedEditCount, 1);
assert.ok(res.normalizedUpdated.includes("export const item150 = 1500;"));
assert.ok(res.normalizedUpdated.includes("export const item0 = 0;"));
assert.ok(res.normalizedUpdated.includes("export const item219 = 219;"));
assert.equal(res.stats.addedLines, 1);
assert.equal(res.stats.removedLines, 1);

// 4. Trailing-whitespace-insensitive fallback preserves match safely.
const wsOriginal = "export function greet() {   \n  return 'hi';\n}\n";
const wsRes = applyTargetedEdits(wsOriginal, [
  { search: "export function greet() {\n  return 'hi';\n}", replace: "export function greet() {\n  return 'hello';\n}" },
]);
assert.equal(wsRes.ok, true);
assert.ok(wsRes.content.includes("return 'hello';"));

// 5. Ambiguous anchor rejected without occurrence selector, accepted with occurrence selector.
const dupOriginal = "const x = 1;\nconst y = 2;\nconst x = 1;\n";
const ambig = applyTargetedEdits(dupOriginal, [{ search: "const x = 1;", replace: "const x = 9;" }]);
assert.equal(ambig.ok, false);
assert.equal(ambig.issues[0]?.code, "AMBIGUOUS_ANCHOR");
const disambig = applyTargetedEdits(dupOriginal, [{ search: "const x = 1;", replace: "const x = 9;", occurrence: 2 }]);
assert.equal(disambig.ok, true);
assert.equal(disambig.content, "const x = 1;\nconst y = 2;\nconst x = 9;\n");

// 6. Stale anchor rejected with closest-line hint.
const stale = applyTargetedEdits("export function computeTotal(n: number) {\n  return n * 2;\n}\n", [
  { search: "export function computeTotal(n: number) {\n  return n * 99;\n}", replace: "export function computeTotal(n: number) {\n  return n * 3;\n}" },
]);
assert.equal(stale.ok, false);
assert.equal(stale.issues[0]?.code, "STALE_ANCHOR");
assert.equal(stale.issues[0]?.line, 1);
assert.ok(stale.issues[0]?.hint);

// 7. No-op edit rejected.
const noop = superviseFileChange({
  filePath: "a.ts",
  mode: "editing",
  originalContent: "export const A = 1;\n",
  edits: [{ search: "export const A = 1;", replace: "export const A = 1;" }],
});
assert.equal(noop.readyToPush, false);
assert.equal(noop.errors[0]?.code, "EMPTY_NOOP_EDIT");

// 8. SHA conflict rejected immediately.
const shaFail = superviseFileChange({
  filePath: "a.ts",
  mode: "editing",
  originalContent: "export const A = 1;\n",
  expectedBlobSha: "1111111aaaaaaa",
  actualBlobSha: "2222222bbbbbbb",
  edits: [{ search: "export const A = 1;", replace: "export const A = 2;" }],
});
assert.equal(shaFail.readyToPush, false);
assert.equal(shaFail.errors[0]?.code, "SHA_CONFLICT");

// 9. Mixed edit inputs rejected.
const mixed = superviseFileChange({
  filePath: "a.ts",
  mode: "editing",
  originalContent: "export const A = 1;\n",
  updatedContent: "export const A = 2;\n",
  edits: [{ search: "export const A = 1;", replace: "export const A = 2;" }],
});
assert.equal(mixed.readyToPush, false);
assert.equal(mixed.errors[0]?.code, "MIXED_EDIT_INPUTS");

// 10. Truncation / syntax failure blocked after reconstruction.
const badSyntax = superviseFileChange({
  filePath: "a.ts",
  mode: "editing",
  originalContent: "export function ok() { return 1; }\n",
  edits: [{ search: "return 1;", replace: "return (1;" }],
});
assert.equal(badSyntax.readyToPush, false);
assert.ok(badSyntax.errors.some((e) => e.stage === "syntax"));

// 11. Path traversal rejected.
const badPath = superviseFileChange({
  filePath: "../etc/passwd",
  mode: "editing",
  originalContent: "x\n",
  edits: [{ search: "x", replace: "y" }],
});
assert.equal(badPath.readyToPush, false);
assert.equal(badPath.errors[0]?.code, "UNSAFE_PATH");

// 12. Chat parser recognizes ```edit:path blocks without treating them as full-file replacements.
const chatResponse = [
  "[EDITING FILE] src/constants.ts",
  "```edit:src/constants.ts",
  "<<<<<<< SEARCH",
  "export const A = 1;",
  "=======",
  "export const A = 2;",
  ">>>>>>> REPLACE",
  "```",
  "",
  "### AI Diff Review",
  "Correctness: verified",
  "Security: verified",
  "Regression: none",
  "Tests: not run",
].join("\n");
const parsedChat = parseCraftResponse(chatResponse);
assert.equal(parsedChat.hasProposal, true);
assert.equal(parsedChat.fileActions.length, 1);
assert.equal(parsedChat.fileActions[0]?.filePath, "src/constants.ts");
assert.equal(parsedChat.fileActions[0]?.isTargetedEdit, true);
assert.equal(parsedChat.fileActions[0]?.newContent, undefined);
assert.ok(parsedChat.fileActions[0]?.editRaw?.includes("<<<<<<< SEARCH"));

// 13. Full-content blocks and diff blocks remain untouched (backward compatibility).
const fullBlock = parseCraftResponse("[CREATING FILE] src/new.ts\n```ts:src/new.ts\nexport const N = 1;\n```");
assert.equal(fullBlock.fileActions[0]?.newContent, "export const N = 1;\n");
assert.equal(fullBlock.fileActions[0]?.isTargetedEdit, undefined);

console.log("ALL 13 github-edit-supervision checks passed.");
