import assert from "node:assert/strict";
import { commandView, jobDigest, stepOutput, stepState } from "../lib/commandDetail";
import { redactSecrets } from "../lib/redact";

const log = "KYVORIX runner starting job x\n\n=== Build project ===\n$ npm run build\nok\n[Build project] exit code 0\n\n=== Run command ===\n$ echo a\necho b\na\nb\n[Run command] exit code 2\n\nKYVORIX runner finished: FAILED\nPushed abc to main.\n";
const build = stepOutput(log, { name: "Build project", status: "completed", conclusion: "success", command: "npm run build" });
assert.deepEqual(build, { request: "npm run build", output: "ok", exitCode: 0, trimmed: false });
assert.equal(stepOutput(log, { name: "Build project", status: "completed", conclusion: "success", command: "detected build command" }).request, "npm run build");
const run = stepOutput(log, { name: "Run command", status: "completed", conclusion: "failure", command: "echo a\necho b" });
assert.deepEqual(run, { request: "echo a\necho b", output: "a\nb", exitCode: 2, trimmed: false });
assert.equal(stepOutput(log, { name: "Push confirmed changes", status: "completed", conclusion: "success" }).output, "Pushed abc to main.");
assert.equal(stepOutput("tail\n[Run tests] exit code 1\n", { name: "Run tests", status: "completed", conclusion: "failure" }).trimmed, true);
assert.equal(stepOutput("", { name: "Run tests", status: "in_progress", conclusion: null }).output, "");
assert.equal(stepState({ name: "a", status: "in_progress", conclusion: null }, false), "stopped");

const secrets = [
  "ghp_" + "a".repeat(36), "vcp_" + "b".repeat(40), "AKIA" + "C".repeat(16),
  "Authorization: basic eC1hY2Nlc3MtdG9rZW46c2VjcmV0", "postgres://admin:hunter2pass@db.example.com/x", "SUPABASE_SERVICE_ROLE_KEY=abcdef123456",
];
for (const secret of secrets) assert.ok(redactSecrets(`run ${secret} now`).includes("***"), secret);
assert.equal(redactSecrets("GITHUB_TOKEN=$TOKEN npm run build https://example.com/a@b"), "GITHUB_TOKEN=$TOKEN npm run build https://example.com/a@b");
const digest = jobDigest({ status: "failed", log_tail: log, progress: [{ name: "Build project", status: "completed", conclusion: "success", command: "detected build command" }, { name: "Run command", status: "completed", conclusion: "failure", command: "echo a\necho b" }] });
assert.equal(digest.finished, true);
assert.deepEqual(digest.steps.map((step) => [step.command, step.state, step.output]), [["npm run build", "passed", "ok"], ["echo a\necho b", "failed", "a\nb"]]);
const done = (name: string, conclusion: string, command?: string) => ({ name, status: "completed", conclusion, command });
const view = commandView([done("Set up Node.js", "success"), done("Audit repository", "success", "audit"), done("Run tests", "failure", "detected test command")], false)!;
assert.deepEqual([view.steps.map((step) => step.name), view.state, view.current.name], [["Audit repository", "Run tests"], "failed", "Run tests"]);
assert.equal(commandView([done("Enable Corepack", "failure")], false)!.steps.length, 1);
assert.equal(commandView([{ name: "Set up Node.js", status: "in_progress", conclusion: null }], true)!.state, "running");
assert.equal(commandView([], false), null);
console.log("Command detail checks passed.");
