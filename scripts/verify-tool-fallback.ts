import assert from "node:assert/strict";
import { validateToolCall } from "../lib/toolCallGuard";
import { buildFallbackToolAnswer } from "../lib/toolFallbackAnswer";

function block(results: unknown[]): string {
  return "\n\nVERIFIED TOOL RESULTS (server-executed):\nintro\n" + JSON.stringify(results) + "\nEND VERIFIED TOOL RESULTS.\n\nrule";
}

// Queued task: explains it is queued, never claims a build outcome, includes nothing invented.
const queued = buildFallbackToolAnswer(block([{ step: 1, tool: "kyvorix_run_development_tasks", verified: true, result: { ok: true, job: { id: "j1", title: "Build" } } }]), "build task එක run කරන්න");
assert.match(queued, /queue/);
assert.match(queued, /Mission Control/);
assert.doesNotMatch(queued, /passed|succeeded/i);

// Finished failed task: status, failed step, reason and run link are all shown.
const failed = buildFallbackToolAnswer(block([{ step: 1, tool: "kyvorix_get_development_task_status", verified: false, result: { ok: true, finished: true, job: { status: "failed", workflowUrl: "https://github.com/a/b/actions/runs/1", lastError: "npm run build failed" }, failedStep: { name: "Build" }, latestOutput: "error TS2322" } }]), "what happened?");
assert.match(failed, /Task status: failed \(finished\)/);
assert.match(failed, /Failed step: Build/);
assert.match(failed, /npm run build failed/);
assert.match(failed, /actions\/runs\/1/);

// Approval required: shows the summary and says nothing ran.
const approval = buildFallbackToolAnswer(block([{ step: 1, tool: "kyvorix_run_development_tasks", verified: false, result: { ok: false, code: "approval_required", summary: "Run: npm audit" } }]), "run it");
assert.match(approval, /Nothing has run/);
assert.match(approval, /npm audit/);

// A failed read tool is reported honestly.
const read = buildFallbackToolAnswer(block([{ step: 1, tool: "github_read_file", verified: false, result: { ok: false, error: "File not found" } }]), "read it");
assert.match(read, /could not be completed: File not found/);

// Unparseable or empty context yields nothing (caller keeps the normal retry behaviour).
assert.equal(buildFallbackToolAnswer("no results here", "x"), "");
assert.equal(buildFallbackToolAnswer(block([]), "x"), "");

// Argument coercion: models send numbers, booleans and arrays as strings; exact conversions are accepted, nonsense is not.
const def = { name: "t", description: "d", parameters: { type: "object" as const, properties: { n: { type: "number" }, b: { type: "boolean" }, a: { type: "array", items: { type: "string" } }, s: { type: "string" } }, additionalProperties: false } };
const ok = validateToolCall(def, { n: "5", b: "TRUE", a: "[\"x\",\"y\"]", s: "keep" });
assert.equal(ok.valid, true);
assert.deepEqual(ok.args, { n: 5, b: true, a: ["x", "y"], s: "keep" });
assert.equal(validateToolCall(def, { n: "five" }).valid, false);
assert.equal(validateToolCall(def, { a: "[1,2]" }).valid, false);
assert.equal(validateToolCall(def, { s: 5 }).valid, false);

console.log("Tool fallback answer checks passed: queued, failed, approval, read errors, empty context.");
