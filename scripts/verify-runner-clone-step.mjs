// Runs the workflow's real "Clone repository" step against a local bare repository
// (the github.com URL is swapped for a local path) for: default branch, branch, tag, commit and a missing ref.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import yaml from "js-yaml";

const workflow = yaml.load(readFileSync(new URL("../templates/kyvorix-environment-runner.yml", import.meta.url), "utf8"));
const step = workflow.jobs.environment.steps.find((item) => item.name === "Clone repository");
assert.ok(step?.run, "the clone step must be a script step");
assert.ok(!step.uses, "the clone step must not depend on actions/checkout");
const marker = 'URL="https://github.com/${KYVORIX_CLONE_REPO}.git"';
assert.ok(step.run.includes(marker));
const root = mkdtempSync(join(tmpdir(), "kyvorix-clone-"));
try {
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.email=a@b", "-c", "user.name=a", ...args], { cwd, encoding: "utf8" }).trim();
  const src = join(root, "src");
  mkdirSync(src);
  git(src, "init", "-q", "-b", "main");
  writeFileSync(join(src, "a.txt"), "a");
  git(src, "add", "."); git(src, "commit", "-qm", "one"); git(src, "tag", "v1");
  git(src, "checkout", "-qb", "develop");
  writeFileSync(join(src, "b.txt"), "b");
  git(src, "add", "."); git(src, "commit", "-qm", "two");
  const sha = git(src, "rev-parse", "HEAD");
  git(src, "checkout", "-q", "main");
  git(root, "clone", "-q", "--bare", src, join(root, "origin.git"));
  const script = join(root, "clone.sh");
  writeFileSync(script, step.run.replace(marker, 'URL="$TEST_URL"'));

  const run = (ref) => {
    const ws = join(root, "ws"); const rt = join(root, "rt");
    rmSync(ws, { recursive: true, force: true }); rmSync(rt, { recursive: true, force: true });
    mkdirSync(ws); mkdirSync(rt);
    const result = spawnSync("bash", ["-e", script], { encoding: "utf8", env: { ...process.env, GITHUB_WORKSPACE: ws, RUNNER_TEMP: rt, KYVORIX_CLONE_REPO: "o/r", KYVORIX_CLONE_REF: ref, KYVORIX_CLONE_TOKEN: "super-secret-token", KYVORIX_CALLBACK_URL: "", TEST_URL: "file://" + join(root, "origin.git") } });
    return { status: result.status, out: result.stdout + result.stderr, files: readdirSync(ws).filter((name) => name !== ".git").sort(), ws };
  };
  let result = run("");
  assert.equal(result.status, 0); assert.deepEqual(result.files, ["a.txt"]);
  result = run("develop");
  assert.equal(result.status, 0); assert.deepEqual(result.files, ["a.txt", "b.txt"]);
  result = run("v1");
  assert.equal(result.status, 0); assert.deepEqual(result.files, ["a.txt"]);
  result = run(sha);
  assert.equal(result.status, 0); assert.deepEqual(result.files, ["a.txt", "b.txt"]);
  const config = readFileSync(join(result.ws, ".git", "config"), "utf8");
  assert.ok(!config.includes("super-secret-token") && !/extraheader|AUTHORIZATION/i.test(config), "credentials must never be stored in .git/config");
  result = run("does-not-exist");
  assert.equal(result.status, 1);
  assert.match(result.out, /Could not clone o\/r at does-not-exist/);
  assert.match(result.out, /Available branches\/tags: .*develop.*main/);
  assert.ok(!result.out.includes("super-secret-token"));
  console.log("Runner clone step checks passed: default branch, branch, tag, commit, missing ref with hints, no stored credentials.");
} finally { rmSync(root, { recursive: true, force: true }); }
