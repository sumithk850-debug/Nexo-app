"use strict";
// KYVORIX runner orchestrator. This file is the source of truth: scripts/sync-runner-template.mjs
// embeds it into the workflow so that every command runs through ONE process that can stream
// its live output back to KYVORIX. It is tested by scripts/verify-runner-orchestrator.ts.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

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
let cancelledByServer = false;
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

// A secret split across two output chunks would slip past a per-chunk mask. Output is therefore masked per
// complete line; a line that never ends is released in pieces that keep the last 120 characters back.
function lineLogger() {
  let held = "";
  return {
    write(chunk) {
      held += chunk;
      const cut = held.lastIndexOf("\n");
      if (cut >= 0) { log(held.slice(0, cut + 1)); held = held.slice(cut + 1); }
      if (held.length > 4000) { log(held.slice(0, held.length - 120)); held = held.slice(held.length - 120); }
    },
    end() { if (held) { log(held); held = ""; } },
  };
}

let currentChild = null;
function stopCurrentChild() {
  const child = currentChild;
  if (!child || child.exitCode !== null) return;
  // The command runs in its own process group, so npm/node children of a shell are stopped with it.
  const signalGroup = (signal) => { try { process.kill(-child.pid, signal); } catch (error) { try { child.kill(signal); } catch (inner) { /* already gone */ } } };
  signalGroup("SIGTERM");
  setTimeout(() => { if (child.exitCode === null) signalGroup("SIGKILL"); }, 5000).unref();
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
        const response = await fetch(callbackUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + callbackToken },
          body: JSON.stringify({ jobId, events: batch }),
          signal: AbortSignal.timeout(10000),
        });
        // 410: the user cancelled this task in KYVORIX. Nothing further may run.
        if (response.status === 410) { cancelledByServer = true; queue.length = 0; stopCurrentChild(); return; }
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
    const child = spawn(file, args, { env: childEnv, cwd: process.cwd(), stdio: ["ignore", fd === null ? "pipe" : fd, "pipe"], detached: process.platform !== "win32" });
    currentChild = child;
    const out = lineLogger();
    const err = lineLogger();
    if (fd === null) { child.stdout.setEncoding("utf8"); child.stdout.on("data", (chunk) => out.write(chunk)); }
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => err.write(chunk));
    child.on("error", (error) => { if (fd !== null) fs.closeSync(fd); log("Could not start " + file + ": " + error.message + "\n"); resolve(127); });
    child.on("close", (code) => { out.end(); err.end(); if (currentChild === child) currentChild = null; if (fd !== null) fs.closeSync(fd); resolve(code === null ? 128 : code); });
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

function yarnIsBerry() {
  const declared = String(pkg.packageManager || "");
  const major = declared.startsWith("yarn@") ? parseInt(declared.slice(5), 10) : NaN;
  if (Number.isFinite(major)) return major >= 2;
  return has(".yarnrc.yml");
}

function lockfileFor(manager) {
  return manager === "pnpm" ? "pnpm-lock.yaml" : manager === "yarn" ? "yarn.lock" : "package-lock.json";
}

// [strict install, relaxed install used only when the lockfile is out of date]
function nodeInstall(manager) {
  const lock = has(lockfileFor(manager));
  if (manager === "pnpm") return [lock ? ["pnpm", ["install", "--frozen-lockfile"]] : ["pnpm", ["install"]], ["pnpm", ["install", "--no-frozen-lockfile"]]];
  if (manager === "yarn") {
    if (yarnIsBerry()) return [lock ? ["yarn", ["install", "--immutable"]] : ["yarn", ["install"]], ["yarn", ["install", "--no-immutable"]]];
    return [lock ? ["yarn", ["install", "--frozen-lockfile"]] : ["yarn", ["install"]], ["yarn", ["install"]]];
  }
  return [lock ? ["npm", ["ci"]] : ["npm", ["install"]], ["npm", ["install", "--no-audit", "--no-fund"]]];
}

// "There is nothing to do here" (no test script, no dependency manifest...) is not a failure of the repository.
// It is reported as a skipped step and never counted as a success.
const NOT_APPLICABLE = -2;

function unsupported(what) {
  log("No supported " + what + " was detected for this repository (looked for package.json, go.mod, Cargo.toml, pyproject.toml, requirements.txt).\n");
  return NOT_APPLICABLE;
}

// Ubuntu runners refuse "pip install" into the system Python (PEP 668), so Python projects get a virtual
// environment that lives outside the repository (nothing extra ends up in a push).
let venvPython = null;
async function pythonBinary() {
  if (venvPython) return venvPython;
  const dir = path.join(env.RUNNER_TEMP || os.tmpdir(), "kyvorix-venv");
  const created = await exec("python3", ["-m", "venv", dir], "python3 -m venv (outside the repository)");
  venvPython = created === 0 ? path.join(dir, "bin", "python") : "python3";
  return venvPython;
}

async function runScript(name) {
  const eco = ecosystem();
  if (eco === "node") {
    const manager = nodeManager();
    if (!pkg.scripts || !pkg.scripts[name]) { log("No " + name + " script found in package.json, so there is nothing to run for this step.\n"); return NOT_APPLICABLE; }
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
      const python = await pythonBinary();
      const probe = await exec(python, ["-c", "import pytest"], "python -c 'import pytest'");
      if (probe !== 0) { const installed = await exec(python, ["-m", "pip", "install", "pytest"]); if (installed !== 0) return installed; }
      return exec(python, ["-m", "pytest"]);
    }
    if (name === "build" || name === "lint") return exec("python3", ["-m", "compileall", "-q", "."], "python3 -m compileall -q .");
  }
  return unsupported(name + " setup");
}

async function install() {
  const eco = ecosystem();
  if (eco === "node") {
    const manager = nodeManager();
    const entry = nodeInstall(manager);
    const code = await exec(entry[0][0], entry[0][1]);
    if (code === 0) return 0;
    log("The strict install failed. Retrying once with a regular install in case the lockfile is out of date.\n");
    const retried = await exec(entry[1][0], entry[1][1]);
    // The retry may rewrite the lockfile; that must never leak into a later push.
    if (has(lockfileFor(manager))) await exec("git", ["checkout", "--", lockfileFor(manager)], "git checkout -- " + lockfileFor(manager) + " (keep the lockfile unchanged)");
    return retried;
  }
  if (eco === "go") return exec("go", ["mod", "download"]);
  if (eco === "rust") return exec("cargo", ["fetch"]);
  if (eco === "python") {
    const python = await pythonBinary();
    if (has("requirements.txt")) return exec(python, ["-m", "pip", "install", "-r", "requirements.txt"]);
    return exec(python, ["-m", "pip", "install", "-e", "."]);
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
  clone: { name: "Clone repository", display: "git clone (done by the clone step)", run: () => sequence([["git", ["log", "-1", "--format=Checked out %h %s"], null], ["git", ["rev-parse", "--abbrev-ref", "HEAD"], null]]) },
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
  const skippedNames = [];
  const timer = setInterval(() => { void flush(); }, 2000);
  log("KYVORIX runner starting job " + jobId + " (" + tasks.join(", ") + ")\n");
  for (const id of tasks) {
    const definition = Object.prototype.hasOwnProperty.call(definitions, id) ? definitions[id] : null;
    if (!definition) { log("Unknown task: " + id + "\n"); failed = true; continue; }
    if (cancelledByServer) { process.stdout.write("This task was cancelled in KYVORIX; stopping.\n"); process.exit(1); }
    if (failed) { step(definition.name, definition.display, "completed", "skipped"); continue; }
    step(definition.name, definition.display, "in_progress", null);
    log("\n=== " + definition.name + " ===\n");
    const code = await definition.run();
    if (code === NOT_APPLICABLE) {
      log("[" + definition.name + "] skipped: nothing to do for this repository\n");
      step(definition.name, definition.display, "completed", "skipped");
      skippedNames.push(definition.name);
      continue;
    }
    log("[" + definition.name + "] exit code " + code + "\n");
    step(definition.name, definition.display, "completed", code === 0 ? "success" : "failure");
    if (code !== 0) failed = true;
  }
  log("\nKYVORIX runner finished: " + (failed ? "FAILED" : skippedNames.length ? "no failures, but these steps had nothing to run: " + skippedNames.join(", ") : "all tasks succeeded") + "\n");
  clearInterval(timer);
  await flush();
  process.exit(failed ? 1 : 0);
}

main().catch(async (error) => {
  log("Runner error: " + (error && error.message ? error.message : String(error)) + "\n");
  await flush();
  process.exit(1);
});
