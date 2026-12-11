// Runs the REAL workflow step (extracted from the generated YAML) in a scratch git repository,
// with a local HTTP server standing in for KYVORIX, and checks live output, failure handling,
// secret masking, push preparation and the workflow's permission model.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workflowText = readFileSync(join(root, "templates/kyvorix-environment-runner.yml"), "utf8");
const workflow = yaml.load(workflowText);

// ---- static safety properties of the workflow -------------------------------------------
const environment = workflow.jobs.environment;
const publish = workflow.jobs.publish;
assert.equal(workflow.permissions.contents, "read");
assert.equal(environment.permissions.contents, "read", "the job that runs user commands must be read-only");
assert.equal(publish.permissions.contents, "write", "only the publish job may write");
assert.deepEqual(Object.keys(publish.permissions), ["contents"]);
assert.equal(workflowText.match(/secrets\.KYVORIX_TARGET_TOKEN/g)?.length, 1, "the target token is referenced exactly once (the checkout)");
assert.ok(!/secrets\./.test(workflowText.replace(/secrets\.KYVORIX_TARGET_TOKEN/g, "")), "no other secret is referenced");
for (const [jobName, job] of Object.entries(workflow.jobs)) {
  for (const stepDef of job.steps) {
    if (stepDef.run) assert.ok(!/\$\{\{/.test(stepDef.run), `${jobName}/${stepDef.name}: expressions must not be interpolated into scripts (injection)`);
  }
}
assert.ok(Object.keys(workflow.on.workflow_dispatch.inputs).length <= 10);
assert.match(publish.if, /has_changes == 'true'/);
assert.match(publish.if, /push_branch != ''/);

const runStep = environment.steps.find((item) => item.id === "run");
assert.ok(runStep?.run.includes("KYVORIX runner starting job"), "the orchestrator is embedded in the workflow step");

// ---- fake KYVORIX callback ---------------------------------------------------------------
const received = [];
let unauthorized = 0;
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    if (req.headers.authorization !== "Bearer secret-callback-token") { unauthorized += 1; res.writeHead(401).end(); return; }
    received.push(...JSON.parse(body).events);
    res.writeHead(200).end("{}");
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const callbackUrl = `http://127.0.0.1:${server.address().port}/cb`;

function git(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}
function makeRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), "kyvorix-runner-"));
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
  return dir;
}

async function runStepIn(dir, env) {
  received.length = 0;
  const scriptPath = join(dir, "..", `step-${Date.now()}-${Math.random().toString(36).slice(2)}.sh`);
  writeFileSync(scriptPath, runStep.run);
  const outputFile = join(dir, "..", `output-${Math.random().toString(36).slice(2)}`);
  writeFileSync(outputFile, "");
  const child = spawn("bash", ["--noprofile", "--norc", "-eo", "pipefail", scriptPath], {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, GITHUB_OUTPUT: outputFile, KYVORIX_JOB_ID: "11111111-1111-4111-8111-111111111111", KYVORIX_CALLBACK_URL: callbackUrl, KYVORIX_CALLBACK_TOKEN: "secret-callback-token", KYVORIX_PATCH_PATH: join(dir, "..", `patch-${Math.random().toString(36).slice(2)}`), GOFLAGS: "-mod=mod", GOPROXY: "off", ...env },
  });
  let stdout = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stdout += chunk));
  const code = await new Promise((resolve) => child.on("close", resolve));
  return { code, stdout, output: readFileSync(outputFile, "utf8"), patchPath: env.KYVORIX_PATCH_PATH ?? null, log: received.filter((e) => e.type === "log").map((e) => e.text).join(""), steps: received.filter((e) => e.type === "step") };
}
const conclusionOf = (steps, name) => [...steps].reverse().find((s) => s.name === name && s.status === "completed")?.conclusion;

// 1. Everything succeeds; output is streamed; the user command cannot see the callback credentials.
let dir = makeRepo({ "package.json": JSON.stringify({ name: "demo", scripts: { test: "node -e \"console.log('unit tests ran')\"" } }) });
let result = await runStepIn(dir, {
  KYVORIX_TASKS: "inspect,git-status,command,test",
  KYVORIX_COMMAND: "echo hello-from-command; echo to-stderr 1>&2; env | grep -c KYVORIX_CALLBACK || echo no-callback-env",
});
assert.equal(result.code, 0, result.stdout);
assert.match(result.log, /\$ echo hello-from-command/, "the command itself is shown");
assert.match(result.log, /hello-from-command/);
assert.match(result.log, /to-stderr/);
assert.match(result.log, /no-callback-env/, "commands must not inherit the callback credentials");
assert.match(result.log, /unit tests ran/);
assert.ok(!result.log.includes("secret-callback-token"));
for (const name of ["Inspect repository", "Inspect Git status", "Run command", "Run tests"]) assert.equal(conclusionOf(result.steps, name), "success", name);
assert.deepEqual(result.steps.filter((s) => s.status === "in_progress").map((s) => s.name), ["Inspect repository", "Inspect Git status", "Run command", "Run tests"], "steps start in order");
assert.equal(unauthorized, 0);

// 2. A failing command stops the run, later tasks are skipped, the job fails.
result = await runStepIn(dir, { KYVORIX_TASKS: "command,test", KYVORIX_COMMAND: "echo before; exit 3" });
assert.equal(result.code, 1);
assert.equal(conclusionOf(result.steps, "Run command"), "failure");
assert.equal(conclusionOf(result.steps, "Run tests"), "skipped");
assert.match(result.log, /exit code 3/);

// 3. Token-shaped output is masked before it leaves the runner.
result = await runStepIn(dir, { KYVORIX_TASKS: "command", KYVORIX_COMMAND: "echo ghp_abcdefghijklmnopqrstuvwxyz0123456789 github_pat_11ABCDEFGHIJKLMNOPQRSTUV_x" });
assert.ok(!/ghp_abcdef|github_pat_11ABC/.test(result.log + result.stdout), "tokens are masked");
assert.match(result.log, /\*\*\*/);

// 4. Push preparation: changes become a patch that applies to a fresh clone; no changes means no push.
result = await runStepIn(dir, { KYVORIX_TASKS: "command,push", KYVORIX_COMMAND: "echo new > added.txt && echo changed >> package.json.bak" , KYVORIX_PATCH_PATH: join(dir, "..", "p1.patch") });
assert.equal(result.code, 0, result.stdout);
assert.match(result.output, /has_changes=true/);
const clone = mkdtempSync(join(tmpdir(), "kyvorix-clone-"));
git(clone, "init", "-q");
spawnSync("git", ["-C", clone, "fetch", "-q", dir, "HEAD"]);
git(clone, "checkout", "-q", "FETCH_HEAD");
git(clone, "apply", "--index", "--binary", join(dir, "..", "p1.patch"));
assert.ok(existsSync(join(clone, "added.txt")), "the patch reproduces the change");
git(dir, "commit", "-q", "-m", "accept the earlier change");
result = await runStepIn(dir, { KYVORIX_TASKS: "inspect,push", KYVORIX_PATCH_PATH: join(dir, "..", "p2.patch") });
assert.equal(result.code, 0);
assert.match(result.output, /has_changes=false/);
assert.match(result.log, /no changes to push/i);

// 5. Without a callback the run still works.
result = await runStepIn(dir, { KYVORIX_TASKS: "command", KYVORIX_COMMAND: "echo quiet", KYVORIX_CALLBACK_URL: "", KYVORIX_CALLBACK_TOKEN: "" });
assert.equal(result.code, 0);
assert.match(result.stdout, /quiet/);
assert.equal(received.length, 0);

// 6. A wrong callback token never breaks the run.
result = await runStepIn(dir, { KYVORIX_TASKS: "command", KYVORIX_COMMAND: "echo still-works", KYVORIX_CALLBACK_TOKEN: "wrong" });
assert.equal(result.code, 0);
assert.ok(unauthorized > 0);

// 7. Other ecosystems: Go (offline-capable) and an unsupported repository.
if (spawnSync("go", ["version"]).status === 0) {
  dir = makeRepo({ "go.mod": "module example.com/demo\n\ngo 1.21\n", "demo.go": "package demo\nfunc One() int { return 1 }\n", "demo_test.go": "package demo\nimport \"testing\"\nfunc TestOne(t *testing.T) { if One() != 1 { t.Fatal(\"no\") } }\n" });
  result = await runStepIn(dir, { KYVORIX_TASKS: "build,test" });
  assert.equal(result.code, 0, result.stdout);
  assert.match(result.log, /go test/);
  assert.equal(conclusionOf(result.steps, "Run tests"), "success");
}
dir = makeRepo({ "notes.txt": "hello" });
result = await runStepIn(dir, { KYVORIX_TASKS: "install" });
assert.equal(result.code, 0, "a repository with nothing to install is not a failed run");
assert.match(result.log, /No supported dependency manifest/);
assert.equal(conclusionOf(result.steps, "Install dependencies"), "skipped", "and it is never reported as a success either");
assert.match(result.log, /had nothing to run: Install dependencies/);

// 7b. A missing build/lint/test script is reported as skipped, not as a failure, and later tasks still run.
dir = makeRepo({ "package.json": JSON.stringify({ name: "noscripts", scripts: { test: "node -e \"console.log('ran')\"" } }) });
result = await runStepIn(dir, { KYVORIX_TASKS: "lint,build,test" });
assert.equal(result.code, 0, result.stdout);
assert.equal(conclusionOf(result.steps, "Run lint checks"), "skipped");
assert.equal(conclusionOf(result.steps, "Build project"), "skipped");
assert.equal(conclusionOf(result.steps, "Run tests"), "success");

// 7c. An out-of-date lockfile no longer fails the whole run: one regular install, and the lockfile stays untouched.
const staleLock = JSON.stringify({ name: "stale", version: "1.0.0", lockfileVersion: 3, requires: true, packages: { "": { name: "stale", version: "1.0.0" } } }, null, 2);
// package.json declares a dependency the lockfile does not know: "npm ci" refuses, a regular install repairs it.
// The dependency is optional-free and offline: a file: dependency on a local folder needs no network.
dir = makeRepo({ "package.json": JSON.stringify({ name: "stale", version: "1.0.0", dependencies: { localdep: "file:./localdep" } }), "package-lock.json": staleLock, "localdep/package.json": JSON.stringify({ name: "localdep", version: "1.0.0" }) });
result = await runStepIn(dir, { KYVORIX_TASKS: "install", npm_config_offline: "true" });
assert.match(result.log, /Retrying once with a regular install/);
assert.equal(readFileSync(join(dir, "package-lock.json"), "utf8"), staleLock, "the lockfile is restored after the retry");
assert.equal(result.code, 0, result.stdout);

// 6c. A token split across two output chunks is still masked.
result = await runStepIn(dir, { KYVORIX_TASKS: "command", KYVORIX_COMMAND: "printf 'ghp_abcdefghijklmnop'; sleep 0.4; printf 'qrstuvwxyz0123456789 done\\n'" });
assert.ok(!(result.log + result.stdout).includes("ghp_abcdefghijklmnopqrstuvwxyz0123456789"), "a token split across chunks is masked");
assert.match(result.log + result.stdout, /\*\*\* done/);

// 7d. A project that pins an old Node does not break the orchestrator (checked structurally: it runs with its own node).
assert.ok(environment.steps.some((item) => item.name === "Set up Node.js for the project"), "the project's own Node version is set up separately");

// 8. An unknown task is refused by the orchestrator even if validation were bypassed.
result = await runStepIn(dir, { KYVORIX_TASKS: "rm-rf" });
assert.equal(result.code, 1);
assert.match(result.log, /Unknown task/);

server.close();
console.log("Runner orchestrator checks passed: live output, failure handling, masking, push patch, permissions, other ecosystems.");
