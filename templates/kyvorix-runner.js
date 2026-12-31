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
// Without a custom command, the workflow's "command" input carries the pages for the screenshot task.
const screenshotPathText = tasks.includes("command") ? "" : userCommand;

// Commands never see the callback credentials or the runner's internal tokens.
const childEnv = Object.assign({}, env);
for (const key of ["KYVORIX_CALLBACK_URL", "KYVORIX_CALLBACK_TOKEN", "KYVORIX_COMMAND", "ACTIONS_RUNTIME_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_URL"]) delete childEnv[key];

const SECRET_PATTERN = /(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g;
const mask = (text) => text
  .replace(SECRET_PATTERN, "***")
  .replace(/\b(vc[pkir]_[A-Za-z0-9]{20,}|sbp_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16})/g, "***")
  .replace(/(authorization\s*[:=]\s*(?:bearer|basic|token)\s+)[^\s"']+/gi, "$1***");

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
  queue.push({ type: "step", name: name.slice(0, 120), command: mask(String(command || "")).slice(0, 4000), status, conclusion });
}

function flush() {
  if (!callbackUrl) return Promise.resolve();
  sending = sending.then(async () => {
    while (queue.length > 0) {
      // A picture is large, so it is sent alone; everything else is batched as before.
      let take = 1;
      if (queue[0].type !== "image") { while (take < 40 && take < queue.length && queue[take].type !== "image") take += 1; }
      const batch = queue.splice(0, take);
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

async function audit() {
  const eco = ecosystem();
  let code = 0;
  if (eco === "node" && (has("package-lock.json") || has("npm-shrinkwrap.json"))) {
    log("Running npm audit (read-only; repository files are not changed).\n");
    code = await exec("npm", ["audit", "--audit-level=high"], "npm audit --audit-level=high");
  } else if (eco === "go") {
    log("Go dependency inventory: go.mod and go.sum are present. A vulnerability scanner is not installed on this runner, so no files are changed.\n");
  } else if (eco === "rust") {
    log("Rust dependency inventory: Cargo.toml/Cargo.lock are present. A vulnerability scanner is not installed on this runner, so no files are changed.\n");
  } else if (eco === "python") {
    log("Python dependency manifest detected. No package installation or vulnerability database download is performed by this read-only audit.\n");
  } else {
    log("No supported dependency manifest was found; continuing with safe repository checks.\n");
  }
  await exec("bash", ["-euo", "pipefail", "-c", "count=$(git ls-files | wc -l); printf 'Tracked files: %s\\n' \"$count\""], "git ls-files | wc -l (tracked-file inventory)");
  const status = await exec("git", ["status", "--short"], "git status --short (audit)");
  const whitespace = await exec("git", ["diff", "--check"], "git diff --check (audit)");
  return code !== 0 ? code : status !== 0 ? status : whitespace;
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

// ---- screenshots ------------------------------------------------------------------------
// Starts the app, opens each page in the runner's own Chrome and reports mobile + desktop pictures. Playwright is
// installed outside the repository, so nothing extra can end up in a push.
const SHOT_PATH = /^\/(?!\/)[A-Za-z0-9._~\-\/%]{0,120}(\?[A-Za-z0-9._~\-=&%]{0,100})?$/;
const SHOT_PORTS = [3100, 3000, 5173, 4173, 8080, 8000, 4321];
const SHOT_VIEWPORTS = [
  { name: "mobile", width: 412, height: 915, mobile: true },
  { name: "desktop", width: 1366, height: 820, mobile: false },
];
const SHOT_MAX_IMAGES = 6;
const SHOT_MAX_BYTES = 330000;

function screenshotPaths() {
  const wanted = screenshotPathText.split(/[\n,]/).map((item) => item.trim()).filter(Boolean);
  const valid = wanted.filter((item) => SHOT_PATH.test(item) && !item.includes("..")).slice(0, 3);
  return valid.length > 0 ? valid : ["/"];
}

let serverChild = null;
function stopServer() {
  const child = serverChild;
  serverChild = null;
  if (!child || child.exitCode !== null) return;
  const signalGroup = (signal) => { try { process.kill(-child.pid, signal); } catch (error) { try { child.kill(signal); } catch (inner) { /* already gone */ } } };
  signalGroup("SIGTERM");
  setTimeout(() => { if (child.exitCode === null) signalGroup("SIGKILL"); }, 4000).unref();
}

async function waitForServer(child, limitMs) {
  const started = Date.now();
  while (Date.now() - started < limitMs) {
    if (child.exitCode !== null) return { error: "The app stopped before it was ready (exit code " + child.exitCode + ")." };
    if (cancelledByServer) return { error: "Cancelled." };
    for (const port of SHOT_PORTS) {
      try {
        // Any HTTP answer (even 404 or 500) proves a web server is listening.
        const response = await fetch("http://127.0.0.1:" + port + "/", { signal: AbortSignal.timeout(2500), redirect: "manual" });
        if (response) return { port };
      } catch (error) { /* not listening yet */ }
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return { error: "The app did not answer on any of the usual ports within " + Math.round(limitMs / 1000) + " seconds." };
}

function startScript() {
  const scripts = pkg.scripts || {};
  if (scripts.dev) return "dev";
  if (scripts.start) return "start";
  return null;
}

async function loadPlaywright() {
  const dir = env.KYVORIX_PLAYWRIGHT_DIR || path.join(env.RUNNER_TEMP || os.tmpdir(), "kyvorix-playwright");
  const modulePath = path.join(dir, "node_modules", "playwright-core");
  if (!has(modulePath)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "kyvorix-playwright", private: true }));
    const installed = await exec("npm", ["install", "--prefix", dir, "--no-audit", "--no-fund", "--ignore-scripts", "playwright-core@1.49.1"], "npm install playwright-core (outside the repository)");
    if (installed !== 0) return null;
  }
  try { return require(modulePath); } catch (error) { log("Could not load playwright-core: " + error.message + "\n"); return null; }
}

function chromePath() {
  if (env.KYVORIX_CHROME_PATH && has(env.KYVORIX_CHROME_PATH)) return env.KYVORIX_CHROME_PATH;
  for (const candidate of ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) if (has(candidate)) return candidate;
  return null;
}

async function takePicture(page, viewport) {
  const height = await page.evaluate(() => (document.body && document.body.scrollHeight > 0 ? document.body.scrollHeight : document.documentElement.scrollHeight)).catch(() => viewport.height);
  const tall = Math.max(viewport.height, Math.min(height, 2200));
  for (const quality of [65, 45, 30]) {
    const buffer = await page.screenshot({ type: "jpeg", quality, fullPage: true, clip: { x: 0, y: 0, width: viewport.width, height: tall } }).catch(() => null);
    if (buffer && buffer.length <= SHOT_MAX_BYTES) return { buffer, height: tall };
  }
  const buffer = await page.screenshot({ type: "jpeg", quality: 40, fullPage: false }).catch(() => null);
  return buffer && buffer.length <= SHOT_MAX_BYTES ? { buffer, height: viewport.height } : null;
}

async function screenshots() {
  if (ecosystem() !== "node") { log("Screenshots currently support Node web projects (a package.json with a dev or start script).\n"); return NOT_APPLICABLE; }
  const script = startScript();
  if (!script) { log("package.json has no dev or start script, so there is no app to open.\n"); return NOT_APPLICABLE; }
  if (!has("node_modules")) { log("Dependencies are not installed. Run the install task before the screenshot task.\n"); return 1; }
  const executable = chromePath();
  if (!executable) { log("No Chrome was found on this runner.\n"); return 1; }
  const playwright = await loadPlaywright();
  if (!playwright) { log("Could not set up the screenshot driver.\n"); return 1; }

  const manager = nodeManager();
  const pages = screenshotPaths();
  log("$ " + manager + " run " + script + "   (PORT=3100)\n");
  const serverEnv = Object.assign({}, childEnv, { PORT: "3100", BROWSER: "none", CI: "true", NEXT_TELEMETRY_DISABLED: "1" });
  const child = spawn(manager, ["run", script], { env: serverEnv, cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
  serverChild = child;
  const out = lineLogger();
  const err = lineLogger();
  child.stdout.setEncoding("utf8"); child.stdout.on("data", (chunk) => out.write(chunk));
  child.stderr.setEncoding("utf8"); child.stderr.on("data", (chunk) => err.write(chunk));
  child.on("error", (error) => log("Could not start the app: " + error.message + "\n"));

  let browser = null;
  let code = 0;
  try {
    const ready = await waitForServer(child, Number(env.KYVORIX_SERVER_WAIT_MS) || 150000);
    if (ready.error) { log(ready.error + "\n"); return 1; }
    const base = "http://127.0.0.1:" + ready.port;
    log("The app is answering on port " + ready.port + ".\n");
    browser = await playwright.chromium.launch({ executablePath: executable, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    let sent = 0;
    let reached = 0;
    for (const pagePath of pages) {
      for (const viewport of SHOT_VIEWPORTS) {
        if (cancelledByServer) return 1;
        const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1, isMobile: viewport.mobile, hasTouch: viewport.mobile });
        const page = await context.newPage();
        const problems = [];
        page.on("console", (message) => { if (message.type() === "error") problems.push(String(message.text()).slice(0, 200)); });
        page.on("pageerror", (error) => problems.push("Uncaught: " + String(error && error.message ? error.message : error).slice(0, 200)));
        try {
          const response = await page.goto(base + pagePath, { waitUntil: "load", timeout: 60000 });
          await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
          await page.waitForTimeout(700);
          const title = await page.title().catch(() => "");
          const status = response ? response.status() : 0;
          const picture = sent < SHOT_MAX_IMAGES ? await takePicture(page, viewport) : null;
          log("[screenshot] " + viewport.name + " " + pagePath + ": HTTP " + status + (title ? ", title \"" + title.slice(0, 80) + "\"" : "") + ", " + problems.length + " console error(s)" + (picture ? "" : ", picture not captured") + "\n");
          for (const problem of problems.slice(0, 3)) log("  - " + problem + "\n");
          if (picture) {
            reached += 1;
            sent += 1;
            if (callbackUrl) queue.push({ type: "image", name: viewport.name + " " + pagePath, path: pagePath, viewport: viewport.name, mime: "image/jpeg", width: viewport.width, height: picture.height, data: picture.buffer.toString("base64") });
            else log("  (no live channel to KYVORIX, so the picture cannot be shown)\n");
          }
        } catch (error) {
          log("[screenshot] " + viewport.name + " " + pagePath + " failed: " + (error && error.message ? String(error.message).split("\n")[0] : "unknown error") + "\n");
        } finally {
          await context.close().catch(() => {});
        }
        await flush();
      }
    }
    if (reached === 0) { log("No screenshot could be captured.\n"); code = 1; }
    else log("Captured " + reached + " screenshot(s).\n");
  } finally {
    if (browser) await browser.close().catch(() => {});
    stopServer();
    out.end(); err.end();
  }
  return code;
}

// ---- live browser ---------------------------------------------------------------------
// The server decides every action; this only carries it out and sends pictures back.
const BROWSE_FRAME_MS = 1200;
const BROWSE_LIMIT_MS = 12 * 60 * 1000;
// Time spent paused or in the user's hands does not count, but the run never outlasts this.
const BROWSE_TOTAL_MS = 45 * 60 * 1000;

function privateAddress(address) {
  if (address.includes(":")) return address === "::1" || address === "::" || /^(f[cd]|fe[89ab])/i.test(address) || (address.startsWith("::ffff:") && privateAddress(address.slice(7)));
  const [a, b] = address.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

const hostChecks = new Map();
function hostAllowed(hostname) {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (!hostChecks.has(host)) {
    hostChecks.set(host, require("node:dns").promises.lookup(host, { all: true })
      .then((found) => found.length > 0 && found.every((item) => !privateAddress(item.address)))
      .catch(() => false));
  }
  return hostChecks.get(host);
}

// Lists what can be used on the page (including same-origin iframes) and marks it with a number.
function readPage() {
  const SELECTOR = "a[href],button,input,textarea,select,summary,[role=button],[role=link],[onclick]";
  const elements = [];
  const share = (value, whole) => Math.round(Math.min(1, Math.max(0, value / whole)) * 1000) / 1000;
  function scanDoc(doc, offsetX, offsetY, frameIdx) {
    try { doc.querySelectorAll("[data-kvx]").forEach((node) => node.removeAttribute("data-kvx")); } catch (e) { return; }
    let nodes = [];
    try { nodes = Array.from(doc.querySelectorAll(SELECTOR)); } catch (e) { return; }
    for (const node of nodes) {
      if (elements.length >= 100) break;
      const box = node.getBoundingClientRect();
      const left = box.left + offsetX;
      const top = box.top + offsetY;
      if (box.width < 2 || box.height < 2 || top + box.height < 0 || top > innerHeight) continue;
      const tag = node.tagName.toLowerCase();
      const type = (node.getAttribute("type") || "").toLowerCase();
      const fill = (node.getAttribute("autocomplete") || "").toLowerCase();
      const secret = type === "password" || fill.startsWith("cc-") || fill === "one-time-code" || fill.includes("password");
      const form = node.form || node.closest("form");
      const sends = Boolean(form) && (form.getAttribute("method") || "get").toLowerCase() !== "get";
      const submitter = (tag === "button" && type !== "button" && type !== "reset") || (tag === "input" && (type === "submit" || type === "image"));
      const field = tag === "input" || tag === "textarea" || tag === "select";
      const label = (node.getAttribute("aria-label") || (field ? (node.labels && node.labels[0] && node.labels[0].innerText) || node.getAttribute("placeholder") || node.getAttribute("name") : node.innerText) || node.getAttribute("value") || node.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 100);
      const i = elements.length;
      node.setAttribute("data-kvx", String(i));
      const place = { x: share(left, innerWidth), y: share(top, innerHeight), w: share(box.width, innerWidth), h: share(box.height, innerHeight) };
      const options = tag === "select"
        ? Array.from(node.options || []).slice(0, 8).map((o) => String(o.text || o.value || "").replace(/\s+/g, " ").trim().slice(0, 60)).filter(Boolean)
        : undefined;
      elements.push({
        i, tag, type, label, secret, submits: sends && (submitter || (field && !secret)), box: place,
        ...(options && options.length ? { options } : {}),
        ...(frameIdx !== undefined ? { frameIdx } : {}),
      });
    }
  }
  scanDoc(document, 0, 0, undefined);
  const iframes = Array.from(document.querySelectorAll("iframe")).slice(0, 6);
  iframes.forEach((frameEl, idx) => {
    try {
      const fDoc = frameEl.contentDocument;
      if (!fDoc) return;
      const rect = frameEl.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20 || rect.bottom < 0 || rect.top > innerHeight) return;
      scanDoc(fDoc, rect.left, rect.top, idx);
    } catch (e) { /* cross-origin iframe */ }
  });
  const tools = Array.from((window.__kvxTools || new Map()).values()).slice(0, 20).map((tool) => ({ name: String(tool.name), description: String(tool.description || "").slice(0, 300), schema: JSON.stringify(tool.inputSchema || {}).slice(0, 800) }));
  const scrollHeight = Math.max(innerHeight, (document.documentElement && document.documentElement.scrollHeight) || 0, (document.body && document.body.scrollHeight) || 0);
  const scrollY = Math.max(0, window.scrollY || 0);
  const maxScroll = Math.max(1, scrollHeight - innerHeight);
  const scrollPct = scrollHeight <= innerHeight + 20 ? 100 : Math.min(100, Math.round((scrollY / maxScroll) * 100));
  const hasModal = Boolean(document.querySelector('[role="dialog"], [aria-modal="true"], dialog[open]'));
  const headings = Array.from(document.querySelectorAll("h1, h2, h3")).map((h) => (h.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80)).filter(Boolean).slice(0, 6);
  return {
    title: document.title,
    text: (document.body ? document.body.innerText : "").replace(/\n{3,}/g, "\n\n").slice(0, 4500),
    elements,
    tools,
    meta: { scrollPct, scrollY: Math.round(scrollY), scrollHeight: Math.round(scrollHeight), hasModal, headings },
  };
}

// Draws temporary Set-of-Mark numbered badges for the vision model ONLY (removed immediately after capture).
function drawMarks(elements) {
  const old = document.getElementById("__kvx-som-overlay");
  if (old) old.remove();
  const root = document.createElement("div");
  root.id = "__kvx-som-overlay";
  root.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;";
  for (const el of (elements || []).slice(0, 60)) {
    if (!el || !el.box) continue;
    const x = Math.round(el.box.x * innerWidth);
    const y = Math.round(el.box.y * innerHeight);
    const w = Math.max(4, Math.round(el.box.w * innerWidth));
    const h = Math.max(4, Math.round(el.box.h * innerHeight));
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;left:" + x + "px;top:" + y + "px;width:" + w + "px;height:" + h + "px;border:1.5px solid rgba(34,211,238,0.9);border-radius:3px;box-sizing:border-box;";
    const badge = document.createElement("span");
    badge.textContent = String(el.i);
    badge.style.cssText = "position:fixed;left:" + Math.max(0, x) + "px;top:" + Math.max(0, y - 14) + "px;background:#0891b2;color:#fff;font:700 10px/12px ui-monospace,monospace;padding:1px 3px;border-radius:3px;box-shadow:0 1px 2px rgba(0,0,0,0.6);";
    root.appendChild(box);
    root.appendChild(badge);
  }
  document.documentElement.appendChild(root);
}
function clearMarks() {
  const old = document.getElementById("__kvx-som-overlay");
  if (old) old.remove();
}

// Collects the tools a page offers to agents (WebMCP).
function collectPageTools() {
  const tools = new Map();
  window.__kvxTools = tools;
  const context = {
    registerTool: async (tool, options) => {
      if (!tool || typeof tool.execute !== "function") return;
      tools.set(String(tool.name), tool);
      if (options && options.signal) options.signal.addEventListener("abort", () => tools.delete(String(tool.name)));
    },
    unregisterTool: (name) => tools.delete(String(name)),
    provideContext: (value) => { tools.clear(); for (const tool of (value && value.tools) || []) void context.registerTool(tool); },
  };
  for (const target of [document, navigator]) {
    try { Object.defineProperty(target, "modelContext", { value: context, configurable: true }); } catch (error) { /* the browser has its own */ }
  }
}

async function browse() {
  if (!callbackUrl) { log("The live browser needs the KYVORIX connection, which this run does not have.\n"); return 1; }
  const executable = chromePath();
  const playwright = executable ? await loadPlaywright() : null;
  if (!playwright) { log("Could not set up the browser.\n"); return 1; }
  const endpoint = callbackUrl.replace(/\/api\/command-execution\/callback$/, "/api/browser-agent/step");
  async function report(body) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + callbackToken },
      body: JSON.stringify(Object.assign({ jobId }, body)),
      signal: AbortSignal.timeout(55000),
    });
    if (response.status === 410) { cancelledByServer = true; return { action: "stop" }; }
    if (!response.ok) throw new Error("KYVORIX answered HTTP " + response.status);
    return response.json();
  }
  const browser = await playwright.chromium.launch({ executablePath: executable, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  let timer = null;
  // Declared out here because the cleanup below needs it: a function declared inside "try" is not visible in "finally".
  let stopCast = async () => {};
  try {
    const VIEWPORTS = {
      mobile: { width: 412, height: 800, quality: 52 },
      desktop: { width: 1280, height: 800, quality: 45 },
    };
    let viewportMode = "mobile";
    let userControlling = false;
    let cdpSession = null;
    let cdpActive = false;
    const context = await browser.newContext({ viewport: { width: VIEWPORTS.mobile.width, height: VIEWPORTS.mobile.height }, isMobile: true, hasTouch: true });
    await context.route("**/*", async (route) => {
      let url;
      try { url = new URL(route.request().url()); } catch (error) { return route.abort(); }
      if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
      return (url.protocol === "http:" || url.protocol === "https:") && (await hostAllowed(url.hostname)) ? route.continue() : route.abort();
    });
    await context.addInitScript(collectPageTools);
    let page = await context.newPage();

    let realtime = null;
    let realtimeSeq = 0;
    let lastDbFrameAt = 0;
    let movingFast = false;

    async function broadcastRealtime(eventName, payload) {
      if (!realtime || !realtime.url || !realtime.anonKey || !realtime.topic) return false;
      try {
        const res = await fetch(realtime.url + "/realtime/v1/api/broadcast", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: realtime.anonKey,
            Authorization: "Bearer " + realtime.anonKey,
          },
          body: JSON.stringify({ messages: [{ topic: realtime.topic, event: eventName, payload }] }),
          signal: AbortSignal.timeout(4000),
        });
        return res.ok;
      } catch (error) {
        return false;
      }
    }

    // Prefer compact WebP (25–40% smaller than JPEG) via CDP, falling back cleanly to JPEG.
    const picture = async (preferWebp) => {
      const cfg = VIEWPORTS[viewportMode] || VIEWPORTS.mobile;
      const q = movingFast ? Math.max(32, cfg.quality - 14) : cfg.quality;
      if (preferWebp && cdpSession) {
        try {
          const out = await cdpSession.send("Page.captureScreenshot", { format: "webp", quality: q });
          if (out && typeof out.data === "string" && out.data.length <= Math.floor((SHOT_MAX_BYTES * 4) / 3)) {
            return { data: out.data, mime: "image/webp" };
          }
        } catch (error) { /* fallback to jpeg */ }
      }
      const bytes = await page.screenshot({ type: "jpeg", quality: q, timeout: 5000 }).catch(() => null);
      return bytes && bytes.length <= SHOT_MAX_BYTES ? { data: bytes.toString("base64"), mime: "image/jpeg" } : null;
    };

    const pictureBase64 = async (preferWebp) => {
      const snap = await picture(preferWebp);
      return snap ? snap.data : null;
    };

    const captureVisionShot = async (elements) => {
      try {
        await page.evaluate(drawMarks, elements || []);
        const snap = await picture(true);
        return snap ? snap.data : null;
      } catch (error) {
        return null;
      } finally {
        await page.evaluate(clearMarks).catch(() => undefined);
      }
    };

    const pageFingerprint = (base64, url) => {
      const h = require("node:crypto").createHash("sha256");
      h.update(String(url || ""));
      h.update(String(base64 || "").slice(0, 24000));
      h.update(String(base64 || "").slice(-12000));
      return h.digest("hex").slice(0, 16);
    };

    const readTabs = () => {
      return context.pages().slice(0, 10).map((p, i) => ({
        i,
        title: String(p.url() || "").slice(0, 60),
        url: String(p.url() || "").slice(0, 240),
        active: p === page,
      }));
    };

    async function switchTab(index) {
      const pages = context.pages();
      const idx = Math.max(0, Math.min(pages.length - 1, Number(index) || 0));
      if (!pages[idx] || pages[idx] === page) return;
      page = pages[idx];
      await page.bringToFront().catch(() => undefined);
      await startScreencast();
      const snap = await picture(true);
      if (snap) queueFrame(snap.data, snap.mime);
    }

    async function saveLoginCookies() {
      try {
        const state = await context.storageState();
        const raw = JSON.stringify(state);
        if (raw.length <= 180000) {
          await report({ type: "save_login", url: page.url(), storageState: raw });
          void broadcastRealtime("meta", { savedLogin: true, url: page.url(), tabs: readTabs() });
        }
      } catch (error) { /* non-fatal */ }
    }

    // Single-flight latest-frame buffer: pushes directly via Supabase Realtime WebSocket when available,
    // and falls back gracefully to throttled DB persistence so frames always arrive smoothly.
    let sendingFrame = false;
    let pendingFrame = null;
    let lastFrame = "";
    let lastSentAt = 0;

    async function flushFrame() {
      if (sendingFrame || !pendingFrame) return;
      const minGap = userControlling ? 140 : 280;
      const wait = minGap - (Date.now() - lastSentAt);
      if (wait > 0) return;
      const entry = pendingFrame;
      pendingFrame = null;
      if (!entry || entry.data === lastFrame || entry.data.length > Math.floor((SHOT_MAX_BYTES * 4) / 3) + 8) return;
      sendingFrame = true;
      lastSentAt = Date.now();
      try {
        realtimeSeq += 1;
        const pushed = realtime
          ? await broadcastRealtime("frame", {
              seq: realtimeSeq,
              mime: entry.mime || "image/jpeg",
              data: entry.data,
              url: page.url(),
              tabs: readTabs(),
              ts: Date.now(),
            })
          : false;
        const needDbSync = !pushed || Date.now() - lastDbFrameAt >= 2500;
        if (needDbSync) {
          const reply = await report({ type: "frame", frame: entry.data, url: page.url() });
          lastDbFrameAt = Date.now();
          if (reply && reply.action === "user" && Array.isArray(reply.inputs)) {
            for (const input of reply.inputs) {
              if (input && input.type === "viewport") await applyViewport(input.mode);
              else if (input && input.type === "tab") await switchTab(input.index);
            }
          }
        }
        lastFrame = entry.data;
      } catch (error) { /* retry on next paint */ }
      sendingFrame = false;
      if (pendingFrame) void flushFrame();
    }

    function queueFrame(base64, mime) {
      if (!base64 || base64 === lastFrame) return;
      pendingFrame = { data: base64, mime: mime || "image/jpeg" };
      void flushFrame();
    }

    async function stopScreencast() {
      cdpActive = false;
      const old = cdpSession;
      cdpSession = null;
      if (old) {
        try { await old.send("Page.stopScreencast"); } catch (error) { /* ignore */ }
        try { await old.detach(); } catch (error) { /* ignore */ }
      }
    }

    stopCast = stopScreencast;

    async function startScreencast() {
      await stopScreencast();
      try {
        const cfg = VIEWPORTS[viewportMode] || VIEWPORTS.mobile;
        const session = await context.newCDPSession(page);
        cdpSession = session;
        session.on("Page.screencastFrame", (event) => {
          // Acknowledge immediately so Chromium keeps emitting frames smoothly.
          void session.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => undefined);
          if (event && typeof event.data === "string") queueFrame(event.data, "image/jpeg");
        });
        await session.send("Page.startScreencast", {
          format: "jpeg",
          quality: cfg.quality,
          maxWidth: cfg.width,
          maxHeight: cfg.height,
          everyNthFrame: 1,
        });
        cdpActive = true;
      } catch (error) {
        cdpActive = false;
      }
    }

    async function applyViewport(mode) {
      const nextMode = mode === "desktop" ? "desktop" : "mobile";
      if (nextMode === viewportMode) return;
      viewportMode = nextMode;
      const cfg = VIEWPORTS[viewportMode];
      await page.setViewportSize({ width: cfg.width, height: cfg.height }).catch(() => undefined);
      await startScreencast();
      const snap = await picture(true);
      if (snap) queueFrame(snap.data, snap.mime);
    }

    context.on("page", (opened) => {
      page = opened;
      void startScreencast();
    });

    await startScreencast();
    // Lightweight heartbeat/fallback: flushes any buffered CDP frame or falls back to screenshot() when CDP is unavailable.
    timer = setInterval(async () => {
      if (pendingFrame) { void flushFrame(); return; }
      if (cdpActive) return;
      const snap = await picture(true);
      if (snap) queueFrame(snap.data, snap.mime);
    }, 350);

    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    async function smartWait(actionName, pressedEnter) {
      if (actionName === "goto" || actionName === "back") {
        await Promise.race([
          page.waitForLoadState("networkidle").catch(() => undefined),
          pause(1500),
        ]);
        await pause(220);
      } else if (actionName === "click" || (actionName === "type" && pressedEnter)) {
        await Promise.race([
          page.waitForLoadState("domcontentloaded").catch(() => undefined),
          pause(900),
        ]);
        await pause(280);
      } else if (actionName === "scroll" || actionName === "type" || actionName === "wait") {
        await pause(260);
      } else {
        await pause(300);
      }
    }
    // A page that is still navigating throws while being read. Wait for it rather than telling the model it is empty.
    async function readPageWhenReady() {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          const seen = await page.evaluate(readPage);
          if (seen.text || seen.elements.length || attempt === 3) return seen;
        } catch (error) {
          if (attempt === 3) log("The page could not be read: " + String(error && error.message ? error.message : error).split("\n")[0].slice(0, 200) + "\n");
        }
        await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => undefined);
        await pause(700);
      }
      return { title: "", text: "", elements: [], meta: {} };
    }
    // What the user did while in control. It is never logged: it can be a password.
    async function userInput(input) {
      const cfg = VIEWPORTS[viewportMode] || VIEWPORTS.mobile;
      const size = page.viewportSize() || { width: cfg.width, height: cfg.height };
      if (input.type === "tap") await page.mouse.click(input.x * size.width, input.y * size.height);
      else if (input.type === "text") await page.keyboard.type(input.text, { delay: 12 });
      else if (input.type === "key") await page.keyboard.press(input.key);
      else if (input.type === "scroll") { movingFast = true; await page.mouse.wheel(0, input.direction === "up" ? -600 : 600); setTimeout(() => { movingFast = false; }, 600); }
      else if (input.type === "back") await page.goBack({ timeout: 15000 });
      else if (input.type === "forward") await page.goForward({ timeout: 15000 });
      else if (input.type === "goto") await page.goto(input.url, { waitUntil: "domcontentloaded", timeout: 30000 });
      else if (input.type === "viewport") await applyViewport(input.mode);
      else if (input.type === "tab") await switchTab(input.index);
      else if (input.type === "save_login") await saveLoginCookies();
    }

    let command = await report({ type: "start" });
    if (command && command.realtime) realtime = command.realtime;
    // Restore optional user-saved login cookies for this origin (only when user opted in earlier).
    if (command && typeof command.storageState === "string") {
      try {
        const parsedState = JSON.parse(command.storageState);
        if (Array.isArray(parsedState.cookies) && parsedState.cookies.length > 0) {
          await context.addCookies(parsedState.cookies).catch(() => undefined);
        }
      } catch (error) { /* ignore malformed saved state */ }
    }
    const started = Date.now();
    let held = 0;
    let failures = 0;
    while (command && command.action !== "stop" && !cancelledByServer) {
      const total = Date.now() - started;
      if (total - held > BROWSE_LIMIT_MS || total > BROWSE_TOTAL_MS) { log("The browser time limit was reached.\n"); return 1; }
      let problem = "";
      let toolResult = "";
      const turnStarted = Date.now();
      const holding = command.action === "hold";
      const byUser = command.action === "user" || command.control === "user";
      userControlling = byUser;
      const resolveTarget = (index) => {
        const sel = '[data-kvx="' + Number(index) + '"]';
        const loc = page.locator(sel).first();
        return loc;
      };
      const clickOrFillInFrames = async (fn) => {
        const direct = resolveTarget(command.index);
        if (await direct.count().catch(() => 0)) return fn(direct);
        for (const frame of page.frames()) {
          if (frame === page.mainFrame()) continue;
          const loc = frame.locator('[data-kvx="' + Number(command.index) + '"]').first();
          if (await loc.count().catch(() => 0)) return fn(loc);
        }
        return fn(direct);
      };
      const beforeFp = (!holding && command.action !== "user" && command.action !== "wait")
        ? pageFingerprint(lastFrame, page.url())
        : null;
      if (!holding && command.action !== "user") log("browser: " + command.action + "\n");
      try {
        if (command.action === "goto") await page.goto(command.url, { waitUntil: "domcontentloaded", timeout: 30000 });
        else if (command.action === "click") await clickOrFillInFrames((loc) => loc.click({ timeout: 8000 }));
        else if (command.action === "type") {
          await clickOrFillInFrames(async (loc) => {
            await loc.fill(String(command.text || ""), { timeout: 8000 });
            if (command.enter) await loc.press("Enter");
          });
        } else if (command.action === "select") {
          const val = String(command.value || "");
          await clickOrFillInFrames(async (loc) => {
            try { await loc.selectOption({ label: val }, { timeout: 6000 }); }
            catch (e) { await loc.selectOption(val, { timeout: 6000 }); }
          });
        } else if (command.action === "tab") await switchTab(command.index);
        else if (command.action === "scroll") { movingFast = true; await page.mouse.wheel(0, command.direction === "up" ? -600 : 600); setTimeout(() => { movingFast = false; }, 600); }
        else if (command.action === "back") await page.goBack({ timeout: 15000 });
        else if (command.action === "tool") {
          toolResult = await page.evaluate(async ([name, args]) => {
            const tool = window.__kvxTools && window.__kvxTools.get(name);
            if (!tool) return "That tool is no longer on the page.";
            const value = await Promise.race([tool.execute(args, {}), new Promise((resolve) => setTimeout(() => resolve("The tool did not answer in time."), 15000))]);
            return String(typeof value === "string" ? value : JSON.stringify(value) || "").slice(0, 2000);
          }, [String(command.name), command.args || {}]);
        } else if (command.action === "user") {
          for (const input of command.inputs || []) await userInput(input);
        }
      } catch (error) {
        problem = command.action === "user" ? "" : String(error && error.message ? error.message : error).split("\n")[0].slice(0, 200);
      }
      if (byUser) await pause(200);
      else if (holding) await pause(900);
      else await smartWait(command.action, command.enter === true);
      if (holding || command.action === "user") held += Date.now() - turnStarted;
      try {
        // While only waiting, the page is not read again, so the numbers of a held action stay valid.
        const seen = holding && !byUser
          ? { title: "", text: "", elements: [], meta: {}, held: true }
          : await readPageWhenReady();
        const tabs = readTabs();
        if (seen.meta && typeof seen.meta === "object") seen.meta.tabCount = tabs.length;
        const cleanSnap = await picture(true);
        const cleanFrame = cleanSnap ? cleanSnap.data : null;
        const afterFp = cleanFrame ? pageFingerprint(cleanFrame, page.url()) : null;
        const visualChanged = beforeFp && afterFp ? beforeFp !== afterFp : true;
        // Set-of-Mark numbered overlay ONLY on the screenshot sent to the vision model — never shown to the user.
        const visionFrame = !holding && !byUser && seen.elements && seen.elements.length > 0
          ? await captureVisionShot(seen.elements)
          : null;
        if (cleanSnap && realtime) {
          void broadcastRealtime("meta", { tabs, url: page.url(), visualChanged });
        }
        command = await report(Object.assign({
          type: "observe",
          url: page.url(),
          error: problem,
          toolResult,
          frame: cleanFrame,
          ...(visionFrame ? { visionFrame } : {}),
          tabs,
          visualChanged,
        }, seen));
        if (command && command.realtime) realtime = command.realtime;
        failures = 0;
      } catch (error) {
        log("Could not reach KYVORIX: " + error.message + "\n");
        failures += 1;
        if (failures >= 3) return 1;
        await pause(2000);
        command = { action: "wait" };
      }
    }
    return cancelledByServer || (command && command.failed) ? 1 : 0;
  } finally {
    if (timer) clearInterval(timer);
    await stopCast().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}

const definitions = {
  clone: { name: "Clone repository", display: "git clone (done by the clone step)", run: () => sequence([["git", ["log", "-1", "--format=Checked out %h %s"], null],["git", ["rev-parse", "--abbrev-ref", "HEAD"], null]]) },
  audit: { name: "Audit repository", display: "dependency/security audit and safe repository checks", run: audit },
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
  browse: { name: "Live browser", display: "carry out the goal in a real browser", run: browse },
  screenshot: { name: "Capture app screenshots", display: "start the app, open pages in Chrome, save mobile + desktop screenshots", run: screenshots },
  command: { name: "Run command", display: userCommand, run: () => exec("bash", ["-e", "-o", "pipefail", "-c", userCommand], userCommand) },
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
