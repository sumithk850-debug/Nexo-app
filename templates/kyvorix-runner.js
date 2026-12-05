"use strict";
// KYVORIX runner orchestrator. This file is the source of truth: scripts/sync-runner-template.mjs
// embeds it into the workflow so that every command runs through ONE process that can stream
// its live output back to KYVORIX. It is tested by scripts/verify-runner-orchestrator.ts.
const { spawn } = require("node:child_process");
const fs = require("node:fs");

const env = process.env;
const jobId = env.KYVORIX_JOB_ID || "";
const tasks = (env.KYVORIX_TASKS || "").split(",").filter(Boolean);
const userCommand = env.KYVORIX_COMMAND || "";
const callbackUrl = env.KYVORIX_CALLBACK_URL || "";
const callbackToken = env.KYVORIX_CALLBACK_TOKEN || "";
const patchPath = env.KYVORIX_PATCH_PATH || "";

// Commands never see the callback credentials or the runner's internal tokens.
const childEnv = Object.assign({}, env);
for (const key of ["KYVORIX_CALLBACK_URL", "KYVORIX_CALLBACK_TOKEN", "KYVORIX_COMMAND", "ACTIONS_RUNTIME_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_URL"]) delete childEnv[key];

const SECRET_PATTERN = /(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g;
const mask = (text) => text.replace(SECRET_PATTERN, "***");

// ---- live reporting ---------------------------------------------------------------
const queue = [];
let sentChars = 0;
let truncated = false;
let sending = Promise.resolve();
const MAX_SENT_CHARS = 400000;
const MAX_CHUNK = 6000;

function enqueueLog(text) {
  for (let offset = 0; offset < text.length; offset += MAX_CHUNK) {
    const piece = text.slice(offset, offset + MAX_CHUNK);
    const last = queue[queue.length - 1];
    if (last && last.type === "log" && last.text.length + piece.length <= MAX_CHUNK) last.text += piece;
    else queue.push({ type: "log", text: piece });
  }
}

function log(text) {
  const clean = mask(text);
  process.stdout.write(clean);
  if (!callbackUrl) return;
  if (sentChars >= MAX_SENT_CHARS) {
    if (!truncated) {
      truncated = true;
      enqueueLog("\n[Live output truncated. The full log is on the GitHub runner page.]\n");
    }
    return;
  }
  sentChars += clean.length;
  enqueueLog(clean);
}

function step(name, command, status, conclusion) {
  if (!callbackUrl) return;
  queue.push({ type: "step", name: name.slice(0, 120), command: String(command || "").slice(0, 300), status, conclusion });
}

function flush() {
  if (!callbackUrl) return Promise.resolve();
  sending = sending.then(async () => {
    while (queue.length > 0) {
      const batch = queue.splice(0, 40);
      try {
        await fetch(callbackUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + callbackToken },
          body: JSON.stringify({ jobId, events: batch }),
          signal: AbortSignal.timeout(10000),
        });
      } catch (error) {
        // Live output is best-effort; the run itself must never fail because of it.
        process.stdout.write("[live output delivery failed: " + (error && error.message ? error.message : "unknown") + "]\n");
        return;
      }
    }
  });
  return sending;
}

// ---- process helpers ----------------------------------------------------------------
function exec(file, args, display, stdoutFile) {
  return new Promise((resolve) => {
    log("$ " + (display || [file].concat(args).join(" ")) + "\n");
    let fd = null;
    if (stdoutFile) fd = fs.openSync(stdoutFile, "w");
    const child = spawn(file, args, { env: childEnv, cwd: process.cwd(), stdio: ["ignore", fd === null ? "pipe" : fd, "pipe"] });
    if (fd === null) { child.stdout.setEncoding("utf8"); child.stdout.on("data", (chunk) => log(chunk)); }
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => log(chunk));
    child.on("error", (error) => { if (fd !== null) fs.closeSync(fd); log("Could not start " + file + ": " + error.message + "\n"); resolve(127); });
    child.on("close", (code) => { if (fd !== null) fs.closeSync(fd); resolve(code === null ? 128 : code); });
  });
}

async function sequence(commands) {
  for (const entry of commands) {
    const code = await exec(entry[0], entry[1], entry[2]);
    if (code !== 0) return code;
  }
  return 0;
}

// ---- project detection ----------------------------------------------------------------
const has = (file) => fs.existsSync(file);
function readPackage() {
  try { return JSON.parse(fs.readFileSync("package.json", "utf8")); } catch (error) { return {}; }
}
const pkg = readPackage();

function ecosystem() {
  if (has("package.json")) return "node";
  if (has("go.mod")) return "go";
  if (has("Cargo.toml")) return "rust";
  if (has("pyproject.toml") || has("requirements.txt") || has("setup.py")) return "python";
  return "unknown";
}

function nodeManager() {
  const declared = String(pkg.packageManager || "").split("@")[0];
  if (["pnpm", "yarn", "npm"].includes(declared)) return declared;
  if (has("pnpm-lock.yaml")) return "pnpm";
  if (has("yarn.lock")) return "yarn";
  return "npm";
}

function nodeInstall(manager) {
  const lock = manager === "pnpm" ? has("pnpm-lock.yaml") : manager === "yarn" ? has("yarn.lock") : has("package-lock.json");
  if (manager === "pnpm") return lock ? ["pnpm", ["install", "--frozen-lockfile"]] : ["pnpm", ["install"]];
  if (manager === "yarn") return lock ? ["yarn", ["install", "--immutable"]] : ["yarn", ["install"]];
  return lock ? ["npm", ["ci"]] : ["npm", ["install"]];
}

function unsupported(what) {
  log("No supported " + what + " was detected for this repository (looked for package.json, go.mod, Cargo.toml, pyproject.toml, requirements.txt).\n");
  return 2;
}

async function runScript(name) {
  const eco = ecosystem();
  if (eco === "node") {
    const manager = nodeManager();
    if (!pkg.scripts || !pkg.scripts[name]) { log("No " + name + " script found in package.json.\n"); return 2; }
    return exec(manager, name === "test" ? ["test"] : ["run", name]);
  }
  if (eco === "go") {
    if (name === "build") return exec("go", ["build", "./..."]);
    if (name === "test") return exec("go", ["test", "./..."]);
    if (name === "lint") return exec("go", ["vet", "./..."]);
  }
  if (eco === "rust") {
    if (name === "build") return exec("cargo", ["build"]);
    if (name === "test") return exec("cargo", ["test"]);
    if (name === "lint") return exec("cargo", ["check"]);
  }
  if (eco === "python") {
    if (name === "test") {
      const probe = await exec("python3", ["-c", "import pytest"], "python3 -c 'import pytest'");
      if (probe !== 0) { const installed = await exec("python3", ["-m", "pip", "install", "pytest"]); if (installed !== 0) return installed; }
      return exec("python3", ["-m", "pytest"]);
    }
    if (name === "build") return exec("python3", ["-m", "compileall", "-q", "."], "python3 -m compileall -q .");
    if (name === "lint") return exec("python3", ["-m", "compileall", "-q", "."], "python3 -m compileall -q .");
  }
  return unsupported(name + " setup");
}

async function install() {
  const eco = ecosystem();
  if (eco === "node") { const entry = nodeInstall(nodeManager()); return exec(entry[0], entry[1]); }
  if (eco === "go") return exec("go", ["mod", "download"]);
  if (eco === "rust") return exec("cargo", ["fetch"]);
  if (eco === "python") {
    if (has("requirements.txt")) return exec("python3", ["-m", "pip", "install", "-r", "requirements.txt"]);
    return exec("python3", ["-m", "pip", "install", "-e", "."]);
  }
  return unsupported("dependency manifest");
}

async function preparePush() {
  if (!patchPath) { log("Internal error: no patch location was provided.\n"); return 1; }
  const staged = await exec("git", ["add", "-A"]);
  if (staged !== 0) return staged;
  const diffed = await exec("git", ["diff", "--cached", "--binary"], "git diff --cached --binary > changes.patch", patchPath);
  if (diffed !== 0) return diffed;
  const size = fs.statSync(patchPath).size;
  const changed = size > 0;
  if (changed) {
    await exec("git", ["diff", "--cached", "--stat"]);
    log("Prepared " + size + " bytes of changes for the push step.\n");
  } else {
    log("There are no changes to push.\n");
  }
  if (size > 25 * 1024 * 1024) { log("The changes are larger than 25 MB and cannot be pushed from the runner.\n"); return 1; }
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, "has_changes=" + (changed ? "true" : "false") + "\n");
  return 0;
}

const definitions = {
  clone: { name: "Clone repository", display: "git clone (done by the checkout step)", run: () => sequence([["git", ["log", "-1", "--format=Checked out %h %s"], null], ["git", ["rev-parse", "--abbrev-ref", "HEAD"], null]]) },
  install: { name: "Install dependencies", display: "detected install command", run: install },
  build: { name: "Build project", display: "detected build command", run: () => runScript("build") },
  lint: { name: "Run lint checks", display: "detected lint command", run: () => runScript("lint") },
  test: { name: "Run tests", display: "detected test command", run: () => runScript("test") },
  inspect: { name: "Inspect repository", display: "ls -la", run: async () => {
    const code = await exec("ls", ["-la"]);
    if (has("package.json")) log("package.json: " + JSON.stringify({ name: pkg.name, scripts: pkg.scripts || {}, packageManager: pkg.packageManager || null }, null, 2) + "\n");
    return code;
  } },
  "git-status": { name: "Inspect Git status", display: "git status --short", run: () => exec("git", ["status", "--short"]) },
  "diff-check": { name: "Check patch whitespace", display: "git diff --check", run: () => exec("git", ["diff", "--check"]) },
  "live-progress": { name: "Verify KYVORIX live progress", display: "pnpm test:live-progress", run: () => exec("pnpm", ["test:live-progress"]) },
  "action-engine": { name: "Verify KYVORIX Action Engine", display: "pnpm test:action-engine", run: () => exec("pnpm", ["test:action-engine"]) },
  "durable-missions": { name: "Verify KYVORIX durable missions", display: "pnpm test:durable-missions", run: () => exec("pnpm", ["test:durable-missions"]) },
  command: { name: "Run command", display: userCommand.split("\n")[0], run: () => exec("bash", ["-e", "-o", "pipefail", "-c", userCommand], userCommand) },
  push: { name: "Prepare changes to push", display: "git add -A && git diff --cached --binary", run: preparePush },
};

async function main() {
  let failed = false;
  const timer = setInterval(() => { void flush(); }, 2000);
  log("KYVORIX runner starting job " + jobId + " (" + tasks.join(", ") + ")\n");
  for (const id of tasks) {
    const definition = Object.prototype.hasOwnProperty.call(definitions, id) ? definitions[id] : null;
    if (!definition) { log("Unknown task: " + id + "\n"); failed = true; continue; }
    if (failed) { step(definition.name, definition.display, "completed", "skipped"); continue; }
    step(definition.name, definition.display, "in_progress", null);
    log("\n=== " + definition.name + " ===\n");
    const code = await definition.run();
    log("[" + definition.name + "] exit code " + code + "\n");
    step(definition.name, definition.display, "completed", code === 0 ? "success" : "failure");
    if (code !== 0) failed = true;
  }
  log("\nKYVORIX runner finished: " + (failed ? "FAILED" : "all tasks succeeded") + "\n");
  clearInterval(timer);
  await flush();
  process.exit(failed ? 1 : 0);
}

main().catch(async (error) => {
  log("Runner error: " + (error && error.message ? error.message : String(error)) + "\n");
  await flush();
  process.exit(1);
});
