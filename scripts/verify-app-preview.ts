import assert from "node:assert/strict";
import { addPreviewError, buildPreviewDocument, isPreviewableApp, previewFixPrompt, summarizeChecks } from "../lib/appPreview";

assert.equal(isPreviewableApp("html", "<!DOCTYPE html><p>x</p>"), true);
assert.equal(isPreviewableApp("html", "<div>fragment</div>"), false);
assert.equal(isPreviewableApp("tsx", "<body></body>"), false);

const page = buildPreviewDocument("<!doctype html><html><head><script>boom()</script></head></html>");
assert.ok(page.startsWith("<!doctype html>"), "the doctype stays first");
assert.ok(page.indexOf("unhandledrejection") < page.indexOf("boom()"), "errors are captured before app code runs");
new Function(page.slice(page.indexOf("<script>") + 8, page.indexOf("</script>")));

let errors: string[] = [];
for (let i = 0; i < 9; i += 1) errors = addPreviewError(addPreviewError(errors, `e${i}`), `e${i}`);
assert.deepEqual(errors, ["e0", "e1", "e2", "e3", "e4"]);
assert.equal(addPreviewError([], { toString: () => "x" }).length, 0);
assert.ok(previewFixPrompt("index.html", ["a"]).includes("- a"));
assert.deepEqual(
  summarizeChecks([
    { width: 360, errors: ["boom"], problems: ["wide"], tapped: 1 },
    { width: 1280, errors: ["boom"], problems: [], tapped: 1 },
  ]),
  ["boom", "wide (at 360px)"],
);
console.log("app preview checks passed");
