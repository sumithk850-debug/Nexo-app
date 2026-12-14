"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_crypto_1 = require("node:crypto");
const node_module_1 = __importDefault(require("node:module"));
const node_path_1 = __importDefault(require("node:path"));
/** The runner's live-output endpoint: one-time job token, bounded storage, masking, no probing. */
const root = node_path_1.default.resolve(__dirname, "..");
const moduleInternals = node_module_1.default;
const originalLoad = moduleInternals._load;
const JOB = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const TOKEN = "one-time-job-token";
const hash = (value) => (0, node_crypto_1.createHash)("sha256").update(value).digest("hex");
let jobs = [];
function fakeAdmin() {
    return {
        from: () => {
            const filters = [];
            let payload = null;
            const api = {
                select() { return api; },
                update(value) { payload = value; return api; },
                eq(col, value) { filters.push((row) => row[col] === value); return api; },
                maybeSingle() { var _a; return Promise.resolve({ data: (_a = jobs.find((row) => filters.every((f) => f(row)))) !== null && _a !== void 0 ? _a : null, error: null }); },
                then(resolve) {
                    jobs.filter((row) => filters.every((f) => f(row))).forEach((row) => Object.assign(row, payload));
                    resolve({ error: null });
                },
            };
            return api;
        },
    };
}
moduleInternals._load = function (request, parent, isMain) {
    if (request === "server-only")
        return {};
    if (request === "next/server")
        return { NextResponse: { json: (body, init) => Response.json(body, init) } };
    if (request === "@/lib/supabaseAdmin.server")
        return { getSupabaseAdmin: fakeAdmin };
    if (request.startsWith("@/"))
        return originalLoad.call(node_module_1.default, node_path_1.default.join(root, request.slice(2)), parent, isMain);
    return originalLoad.call(node_module_1.default, request, parent, isMain);
};
function reset(overrides = {}) {
    jobs = [Object.assign({ id: JOB, status: "running", callback_hash: hash(TOKEN), log_tail: null, progress: [{ name: "Set up job", status: "completed", conclusion: "success" }], created_at: new Date().toISOString() }, overrides)];
}
async function main() {
    const { applyRunnerEvents, LOG_TAIL_MAX_CHARS } = require(node_path_1.default.join(root, "lib/commandCallback.server.js"));
    const route = require(node_path_1.default.join(root, "app/api/command-execution/callback/route.js"));
    // Accepts output and steps with the right token.
    reset();
    let result = await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [
            { type: "log", text: "$ npm test\nok\n" },
            { type: "step", name: "Run tests", command: "detected test command", status: "in_progress", conclusion: null },
            { type: "step", name: "Run tests", command: "detected test command", status: "completed", conclusion: "success" },
            { type: "step", name: "Push confirmed changes", status: "completed", conclusion: "failure" },
        ] });
    strict_1.default.deepEqual(result, { ok: true });
    strict_1.default.equal(jobs[0].log_tail, "$ npm test\nok\n");
    strict_1.default.equal(jobs[0].progress.length, 3, "steps are upserted by name, GitHub's own steps are kept");
    strict_1.default.deepEqual(jobs[0].progress.find((s) => s.name === "Run tests"), { name: "Run tests", status: "completed", conclusion: "success", command: "detected test command" });
    // Output accumulates, tokens are masked, the tail is bounded.
    await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [{ type: "log", text: "leak ghp_abcdefghijklmnopqrstuvwxyz0123456789 end\n" }] });
    strict_1.default.ok(!jobs[0].log_tail.includes("ghp_abcdef"));
    strict_1.default.ok(jobs[0].log_tail.includes("leak *** end"));
    for (let i = 0; i < 20; i += 1)
        await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [{ type: "log", text: "x".repeat(7000) }] });
    strict_1.default.ok(jobs[0].log_tail.length <= LOG_TAIL_MAX_CHARS, "the stored output is bounded");
    // Wrong or missing token, unknown job, and a job without live output all look identical (401).
    reset();
    for (const [jobId, token] of [[JOB, "wrong"], [JOB, ""], [OTHER, TOKEN], [JOB, TOKEN + " "]]) {
        result = await applyRunnerEvents({ jobId, token, events: [{ type: "log", text: "x" }] });
        strict_1.default.deepEqual(result, { ok: false, status: 401, error: "Unauthorized." }, `${jobId}/${token}`);
    }
    strict_1.default.equal(jobs[0].log_tail, null, "nothing was stored for rejected requests");
    reset({ callback_hash: null });
    strict_1.default.equal((await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [{ type: "log", text: "x" }] })).ok, false);
    // Malformed input and stale / cancelled jobs.
    reset();
    strict_1.default.equal((await applyRunnerEvents({ jobId: "nope", token: TOKEN, events: [{}] })).ok, false);
    strict_1.default.equal((await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [] })).ok, false);
    strict_1.default.equal((await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: new Array(41).fill({ type: "log", text: "x" }) })).ok, false);
    const garbage = await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [null, 5, "x", { type: "log", text: 5 }, { type: "step", name: "" }, { type: "log", text: "y".repeat(9000) }] });
    strict_1.default.deepEqual(garbage, { ok: true });
    strict_1.default.equal(jobs[0].log_tail, "", "invalid events add nothing");
    reset({ created_at: new Date(Date.now() - 6 * 3600000).toISOString() });
    strict_1.default.equal((await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [{ type: "log", text: "x" }] })).ok, false);
    reset({ status: "cancelled" });
    strict_1.default.equal((await applyRunnerEvents({ jobId: JOB, token: TOKEN, events: [{ type: "log", text: "x" }] })).ok, false);
    // The HTTP route.
    reset();
    const call = (body, auth, length) => route.POST({
        headers: new Headers(Object.assign(Object.assign({}, (auth ? { authorization: auth } : {})), (length ? { "content-length": length } : {}))),
        text: async () => body,
    });
    let response = await call(JSON.stringify({ jobId: JOB, events: [{ type: "log", text: "hello" }] }), `Bearer ${TOKEN}`);
    strict_1.default.equal(response.status, 200);
    strict_1.default.equal(jobs[0].log_tail, "hello");
    strict_1.default.equal((await call(JSON.stringify({ jobId: JOB, events: [{ type: "log", text: "x" }] }), "Bearer nope")).status, 401);
    strict_1.default.equal((await call(JSON.stringify({ jobId: JOB, events: [{ type: "log", text: "x" }] }))).status, 401);
    strict_1.default.equal((await call("not json", `Bearer ${TOKEN}`)).status, 400);
    strict_1.default.equal((await call("{}", `Bearer ${TOKEN}`, "999999")).status, 413);
    strict_1.default.equal((await call("x".repeat(750000), `Bearer ${TOKEN}`)).status, 413);
    console.log("Runner callback checks passed: token auth, bounded storage, masking, no probing.");
}
main().catch((error) => { console.error(error); process.exit(1); });
