import assert from "node:assert/strict";
import {
  applyUnifiedDiff,
  generateUnifiedDiff,
  reassembleFileChunks,
  runFileEditPipeline,
  validateFileIntegrity,
  validateFileSyntax,
  validateUnifiedDiff,
} from "../lib/fileEditEngine";
import { parseCraftResponse } from "../lib/craftParser";

function run() {
  // 1. Valid package.json full-file edit with round-trip diff verification
  const origPkg = JSON.stringify(
    {
      name: "kyvorix-ai",
      version: "1.0.0",
      scripts: { dev: "next dev", build: "next build" },
      dependencies: { next: "16.4.6", react: "19.3.0" },
    },
    null,
    2
  ) + "\n";
  const updatedPkg = JSON.stringify(
    {
      name: "kyvorix-ai",
      version: "1.1.0",
      scripts: { dev: "next dev", build: "next build", "test:file-edit-engine": "node test.js" },
      dependencies: { next: "16.4.6", react: "19.3.0" },
    },
    null,
    2
  ) + "\n";

  const pkgResult = runFileEditPipeline({
    filePath: "package.json",
    mode: "editing",
    originalContent: origPkg,
    updatedContent: updatedPkg,
  });
  assert.equal(pkgResult.readyToPush, true, "Valid package.json edit should be ready to push");
  assert.equal(pkgResult.errors.length, 0);
  assert.ok(pkgResult.diff.startsWith("diff --git a/package.json b/package.json\n"));
  assert.ok(pkgResult.diff.includes("--- a/package.json\n+++ b/package.json\n"));
  const appliedPkg = applyUnifiedDiff(origPkg, pkgResult.diff);
  assert.equal(appliedPkg.ok, true);
  assert.equal(appliedPkg.content, updatedPkg);

  // 2. Broken JSON syntax must block push
  const badJsonResult = runFileEditPipeline({
    filePath: "package.json",
    mode: "editing",
    originalContent: origPkg,
    updatedContent: '{ "name": "kyvorix-ai", "dependencies": { "next": "16.4.6", } }',
  });
  assert.equal(badJsonResult.readyToPush, false);
  assert.equal(badJsonResult.stages.syntax, false);
  assert.ok(badJsonResult.errors.some((e) => e.code === "INVALID_JSON"));

  // 3. Partial package.json missing critical keys must block push
  const partialPkgResult = runFileEditPipeline({
    filePath: "package.json",
    mode: "editing",
    originalContent: origPkg,
    updatedContent: JSON.stringify({ name: "kyvorix-ai", version: "1.1.0" }, null, 2) + "\n",
  });
  assert.equal(partialPkgResult.readyToPush, false);
  assert.equal(partialPkgResult.stages.integrity, false);
  assert.ok(partialPkgResult.errors.some((e) => e.code === "MISSING_CRITICAL_JSON_KEYS"));

  // 4. Empty replacement of non-empty file must block push
  const emptyReplace = runFileEditPipeline({
    filePath: "lib/example.ts",
    mode: "editing",
    originalContent: "export const a = 1;\n",
    updatedContent: "   \n",
  });
  assert.equal(emptyReplace.readyToPush, false);
  assert.ok(emptyReplace.errors.some((e) => e.code === "EMPTY_REPLACEMENT"));

  // 5. Malformed anchor `-- a/package.json` must be explicitly rejected
  const malformedDiff = [
    "diff --git a/package.json b/package.json",
    "-- a/package.json",
    "++ b/package.json",
    "@@ -1,2 +1,2 @@",
    ' "name": "kyvorix-ai",',
    '-"version": "1.0.0"',
    '+"version": "1.1.0"',
  ].join("\n");
  const badAnchor = validateUnifiedDiff(malformedDiff, "package.json");
  assert.equal(badAnchor.valid, false);
  assert.ok(badAnchor.issues.some((i) => i.code === "MALFORMED_OLD_HEADER"));
  assert.ok(badAnchor.issues.some((i) => i.code === "MALFORMED_NEW_HEADER"));

  // 6. Newly introduced truncation placeholder must block push
  const origTs = [
    'import { z } from "zod";',
    "export function alpha(x: number): number {",
    "  return x + 1;",
    "}",
    "export function beta(x: number): number {",
    "  return x * 2;",
    "}",
  ].join("\n") + "\n";
  const truncatedTs = [
    'import { z } from "zod";',
    "export function alpha(x: number): number {",
    "  return x + 2;",
    "}",
    "// ... existing code unchanged ...",
  ].join("\n") + "\n";
  const truncResult = runFileEditPipeline({
    filePath: "lib/math.ts",
    mode: "editing",
    originalContent: origTs,
    updatedContent: truncatedTs,
  });
  assert.equal(truncResult.readyToPush, false);
  assert.equal(truncResult.stages.reconstruction, false);
  assert.ok(truncResult.errors.some((e) => e.code === "TRUNCATION_PLACEHOLDER"));

  // 7. Unbalanced TS/TSX syntax must block push
  const brokenTs = validateFileSyntax("components/Demo.tsx", "export function Demo() {\n  return (<div>hi</div>;\n}\n");
  assert.equal(brokenTs.valid, false);
  assert.ok(brokenTs.issues.some((i) => i.code === "SYNTAX_ERROR"));

  // 8. Unbalanced CSS syntax must block push
  const brokenCss = validateFileSyntax("styles/app.css", ".btn { color: red;\n");
  assert.equal(brokenCss.valid, false);
  assert.ok(brokenCss.issues.some((i) => i.code === "UNCLOSED_DELIMITER"));

  // 9. Conflict markers must block push
  const conflictRes = validateFileSyntax("lib/conflict.ts", "export const x = 1;\n<<<<<<< HEAD\nexport const y = 2;\n");
  assert.equal(conflictRes.valid, false);
  assert.ok(conflictRes.issues.some((i) => i.code === "MERGE_CONFLICT_MARKER"));

  // 10. Large-file chunk reassembly preserves exact content & validates
  const assembled = reassembleFileChunks(["export const part1 = 1;\n", "export const part2 = 2;\n"]);
  const createRes = runFileEditPipeline({
    filePath: "lib/newModule.ts",
    mode: "creating",
    originalContent: "",
    updatedContent: assembled,
  });
  assert.equal(createRes.readyToPush, true);
  assert.ok(createRes.diff.includes("--- /dev/null\n+++ b/lib/newModule.ts\n"));
  assert.equal(applyUnifiedDiff("", createRes.diff).content, assembled);

  // 11. Deleting a file produces valid /dev/null diff
  const deleteRes = runFileEditPipeline({
    filePath: "lib/old.ts",
    mode: "deleting",
    originalContent: "export const legacy = true;\n",
    updatedContent: "",
  });
  assert.equal(deleteRes.readyToPush, true);
  assert.ok(deleteRes.diff.includes("--- a/lib/old.ts\n+++ /dev/null\n"));
  assert.equal(applyUnifiedDiff("export const legacy = true;\n", deleteRes.diff).content, "");

  // 12. Valid large integrity check warns on minor symbol rename without blocking
  const renamedIntegrity = validateFileIntegrity(
    "lib/math.ts",
    origTs,
    origTs.replace("function beta(", "function gamma("),
    "editing"
  );
  assert.equal(renamedIntegrity.valid, true);
  assert.ok(renamedIntegrity.missingSymbols.includes("beta"));

  // 13. Valid diff generation preserves exact line numbers with multiple hunks
  const multiOrig = Array.from({ length: 30 }, (_, idx) => `const line${idx + 1} = ${idx + 1};`).join("\n") + "\n";
  const multiNew = multiOrig
    .replace("const line2 = 2;", "const line2 = 200;")
    .replace("const line28 = 28;", "const line28 = 2800;");
  const multiDiff = generateUnifiedDiff("lib/multi.ts", multiOrig, multiNew);
  assert.equal(validateUnifiedDiff(multiDiff, "lib/multi.ts").hunkCount, 2);
  assert.equal(applyUnifiedDiff(multiOrig, multiDiff).content, multiNew);

  // 14. A complete Git unified patch is reconstructed by the same pipeline
  // that validates complete-file replacements; the result must round-trip.
  const patchOriginal = JSON.stringify({ name: "kyvorix-ai", version: "1.0.0", scripts: { build: "next build" }, dependencies: { next: "16.4.6" } }, null, 2) + "\n";
  const patchUpdated = patchOriginal.replace('"version": "1.0.0"', '"version": "1.1.0"');
  const suppliedPatch = generateUnifiedDiff("package.json", patchOriginal, patchUpdated);
  const patchPipeline = runFileEditPipeline({
    filePath: "package.json",
    mode: "editing",
    originalContent: patchOriginal,
    rawDiff: suppliedPatch,
  });
  assert.equal(patchPipeline.readyToPush, true, JSON.stringify(patchPipeline.errors));
  assert.equal(patchPipeline.normalizedUpdated, patchUpdated);
  assert.equal(patchPipeline.stages.reconstruction, true);
  assert.equal(patchPipeline.stages.roundtrip, true);

  // 15. Header corruption must fail closed before producing a pushable file.
  const brokenHeaderPatch = suppliedPatch.replace("--- a/package.json", "-- a/package.json");
  const rejectedPatch = runFileEditPipeline({
    filePath: "package.json",
    mode: "editing",
    originalContent: patchOriginal,
    rawDiff: brokenHeaderPatch,
  });
  assert.equal(rejectedPatch.readyToPush, false);
  assert.equal(rejectedPatch.stages.reconstruction, false);
  assert.ok(rejectedPatch.errors.some((issue) => issue.code === "MALFORMED_OLD_HEADER"));

  // 16. Full content and patch content share the exact same integrity and
  // round-trip checks, including package.json critical keys.
  const fullPipeline = runFileEditPipeline({
    filePath: "package.json",
    mode: "editing",
    originalContent: patchOriginal,
    updatedContent: patchUpdated,
  });
  assert.equal(fullPipeline.readyToPush, true, JSON.stringify(fullPipeline.errors));
  assert.equal(fullPipeline.normalizedUpdated, patchPipeline.normalizedUpdated);
  assert.equal(fullPipeline.stages.roundtrip, true);

  console.log("ALL 16 file-edit-engine assertions passed.");
}

run();

// Real code that a character scanner gets wrong must pass; broken code must not.
for (const [path, content] of [
  ["a.tsx", "export const A = () => <p>Don't stop (</p>;\n"],
  ["a.ts", "const r = /['\"(]/g;\nconst s = `a ${`b ${r.source}`} c`;\n"],
  ["tsconfig.json", "{\n  // note\n  \"a\": 1,\n}\n"],
  ["a.html", "<script>let i = 2; while (i-->0) {}</script>\n"],
] as const) assert.equal(runFileEditPipeline({ filePath: path, mode: "creating", updatedContent: content }).readyToPush, true, path);
assert.equal(runFileEditPipeline({ filePath: "a.ts", mode: "creating", updatedContent: "function a( {\n" }).readyToPush, false);
assert.equal(runFileEditPipeline({ filePath: "a.json", mode: "creating", updatedContent: "{," }).readyToPush, false);
assert.equal(runFileEditPipeline({ filePath: "a.md", mode: "editing", originalContent: "- a/b\nx\n", updatedContent: "x\n" }).readyToPush, true);
// 17. The chat parser preserves exact full-file bodies and ignores Git headers
// when deriving display-only change counts from a complete unified diff.
const exactBody = ["{", '  "name": "kyvorix-ai",', '  "version": "1.0.0"', "}"].join("\n") + "\n";
const parsedFull = parseCraftResponse("[EDITING FILE] package.json\n```json:package.json\n" + exactBody + "```");
assert.equal(parsedFull.fileActions[0]?.newContent, exactBody);
const parserPatchText = [
  "diff --git a/package.json b/package.json",
  "--- a/package.json",
  "+++ b/package.json",
  "@@ -1,2 +1,2 @@",
  ' {"name": "kyvorix-ai"},',
  '-"version": "1.0.0"',
  '+"version": "1.1.0"',
].join("\n") + "\n";
const parsedPatch = parseCraftResponse("[EDITING FILE] package.json\n```diff:package.json\n" + parserPatchText + "```");
assert.equal(parsedPatch.fileActions[0]?.diffRaw, parserPatchText);
assert.equal(parsedPatch.fileActions[0]?.diffHunk?.remove.includes("--- a/package.json"), false);
assert.equal(parsedPatch.fileActions[0]?.diffHunk?.add.includes("+++ b/package.json"), false);
console.log("parser-backed checks passed");
