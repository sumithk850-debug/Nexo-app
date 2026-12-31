import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import Module from "node:module";
import path from "node:path";

/** The runner's live-output endpoint: one-time job token, bounded storage, masking, no probing. */
const root = path.resolve(__dirname, "..");
const moduleInternals = Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
const originalLoad = moduleInternals._load;

const JOB = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const TOKEN = "one-time-job-token";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
type Row = Record<string, any>;
let jobs: Row[] = [];

function fakeAdmin() {
  return {
    from: () => {
      const filters: Array<(row: Row) => boolean> = [];
      let payload: Row | null = null;
      const api: any = {
        select() { return api; },
        update(value: Row) { payload = value; return api; },
        eq(col: string, value: unknown) { filters.push((row) => row[col] === value); return api; },
        maybeSingle() { return Promise.resolve({ data: jobs.find((row) => filters.every((f) => f(row))) ?? null, error: null }); },
        then(resolve: (value: unknown) => void) {
          jobs.filter((row) => filters.every((f) => f(row))).forEach((row) => Object.assign(row, payload));
          resolve({ error: null });
        },
      };
      return api;
    },
  };
}
moduleInternals._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === "server-only") return {};
  if (request === "next/server") return { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } };
  if (request === "@/lib/supabaseAdmin.server") return { getSupabaseAdmin: fakeAdmin };
  if (request.startsWith("@/")) return originalLoad.call(Module, path.join(root, request.slice(2)), parent, isMain);
  return originalLoad.call(Module, request, parent, isMain);
};

function reset(overrides: Row = {}) {
  jobs = [{ id: JOB, status: "running", callback_hash: hash(TOKEN), log_tail: null, progress: [{ name: "Set up job", status: "completed", conclusion: "success" }], created_at: new Date().toISOString(), ...overrides }];
}

async function main() {
  const { applyRunnerEvents, LOG_TAIL_MAX_CHARS } = require(path.join(root, "lib/commandCallback.server.js"));
  const route = require(path.join(root, "app/api/command-execution/callback/route.js"));

  // Accepts output and steps with the right token.
  reset();
  let result = await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [
    { type: "log", text: "$ npm test\nok\n" },
    { type: "step", name: "Run tests", command: "detected test command", status: "in_progress", conclusion: null },
    { type: "step", name: "Run tests", command: "detected test command", status: "completed", conclusion: "success" },
    { type: "step", name: "Push confirmed changes", status: "completed", conclusion: "failure" },
  ] });
  assert.deepEqual(result, { ok: true });
  assert.equal(jobs[0].log_tail, "$ npm test\nok\n");
  assert.equal(jobs[0].progress.length, 3, "steps are upserted by name, GitHub's own steps are kept");
  const { startedAt, endedAt, ...tests } = jobs[0].progress.find((s: Row) => s.name === "Run tests");
  assert.deepEqual(tests, { name: "Run tests", status: "completed", conclusion: "success", command: "detected test command" });
  assert.ok(Date.parse(startedAt) <= Date.parse(endedAt), "the server records when a step started and ended");

  // Output accumulates, tokens are masked, the tail is bounded.
  await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [{ type: "log", text: "leak ghp_abcdefghijklmnopqrstuvwxyz0123456789 end\n" }] });
  assert.ok(!jobs[0].log_tail.includes("ghp_abcdef"));
  assert.ok(jobs[0].log_tail.includes("leak *** end"));
  for (let i = 0; i < 20; i += 1) await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [{ type: "log", text: "x".repeat(7000) }] });
  assert.ok(jobs[0].log_tail.length <= LOG_TAIL_MAX_CHARS, "the stored output is bounded");

  // Wrong or missing token, unknown job, and a job without live output all look identical (401).
  reset();
  for (const [jobId, token] of [[JOB, "wrong"], [JOB, ""], [OTHER, TOKEN], [JOB, TOKEN + " "]] as Array<[string, string]>) {
    result = await applyRunnerEvents({ jobId, token, events: [{ type: "log", text: "x" }] });
    assert.deepEqual(result, { ok: false, status: 401, error: "Unauthorized." }, `${jobId}/${token}`);
  }
  assert.equal(jobs[0].log_tail, null, "nothing was stored for rejected requests");
  reset({ callback_hash: null });
  assert.equal((await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [{ type: "log", text: "x" }] })).ok, false);

  // Malformed input and stale / cancelled jobs.
  reset();
  assert.equal((await applyRunnerEvents({ jobId: "nope", token: TOKEN, events: [{}] })).ok, false);
  assert.equal((await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [] })).ok, false);
  assert.equal((await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: new Array(41).fill({ type: "log", text: "x" }) })).ok, false);
  const garbage = await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [null, 5, "x", { type: "log", text: 5 }, { type: "step", name: "" }, { type: "log", text: "y".repeat(9000) }] });
  assert.deepEqual(garbage, { ok: true });
  assert.equal(jobs[0].log_tail, "", "invalid events add nothing");
  reset({ created_at: new Date(Date.now() - 6 * 3600_000).toISOString() });
  assert.equal((await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [{ type: "log", text: "x" }] })).ok, false);
  reset({ status: "cancelled" });
  assert.equal((await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [{ type: "log", text: "x" }] })).ok, false);

  // The HTTP route.
  reset();
  const call = (body: string, auth?: string, length?: string) => route.POST({
    headers: new Headers({ ...(auth ? { authorization: auth } : {}), ...(length ? { "content-length": length } : {}) }),
    text: async () => body,
  });
  let response = await call(JSON.stringify({ jobId: JOB, events: [{ type: "log", text: "hello" }] }), `Bearer ${TOKEN}`);
  assert.equal(response.status, 200);
  assert.equal(jobs[0].log_tail, "hello");
  assert.equal((await call(JSON.stringify({ jobId: JOB, events: [{ type: "log", text: "x" }] }), "Bearer nope")).status, 401);
  assert.equal((await call(JSON.stringify({ jobId: JOB, events: [{ type: "log", text: "x" }] }))).status, 401);
  assert.equal((await call("not json", `Bearer ${TOKEN}`)).status, 400);
  assert.equal((await call("{}", `Bearer ${TOKEN}`, "999999")).status, 413);
  assert.equal((await call("x".repeat(750_000), `Bearer ${TOKEN}`)).status, 413);

  console.log("Runner callback checks passed: token auth, bounded storage, masking, no probing.");
}

main().catch((error) => { console.error(error); process.exit(1); });
