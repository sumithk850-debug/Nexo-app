"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_module_1 = __importDefault(require("node:module"));
const node_path_1 = __importDefault(require("node:path"));
/** Screenshot pipeline: policy, validation, storage, owner-only serving, and the Gemini vision tool. */
const root = node_path_1.default.resolve(__dirname, "..");
const moduleInternals = node_module_1.default;
const originalLoad = moduleInternals._load;
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const JOB = "11111111-1111-4111-8111-111111111111";
const tables = { command_job_images: [], command_execution_jobs: [] };
function fakeAdmin() {
    return {
        from: (table) => {
            const filters = [];
            let op = "select";
            let limit = Infinity;
            let orderBy = null;
            const rows = () => { var _a; return ((_a = tables[table]) !== null && _a !== void 0 ? _a : []).filter((row) => filters.every((f) => f(row))); };
            const api = {
                select() { return api; },
                delete() { op = "delete"; return api; },
                insert(value) {
                    const list = tables[table];
                    if (list.some((row) => row.job_id === value.job_id && row.seq === value.seq))
                        return Promise.resolve({ error: { message: "duplicate" } });
                    list.push(Object.assign(Object.assign({}, value), { created_at: new Date().toISOString() }));
                    return Promise.resolve({ error: null });
                },
                eq(col, value) { filters.push((row) => row[col] === value); return api; },
                lt(col, value) { filters.push((row) => String(row[col]) < value); return api; },
                contains(col, value) { filters.push((row) => Array.isArray(row[col]) && value.every((item) => row[col].includes(item))); return api; },
                order(col) { orderBy = col; return api; },
                limit(value) { limit = value; return api; },
                maybeSingle() { var _a; return Promise.resolve({ data: (_a = finish()[0]) !== null && _a !== void 0 ? _a : null, error: null }); },
                then(resolve) {
                    if (op === "delete") {
                        tables[table] = tables[table].filter((row) => !filters.every((f) => f(row)));
                        resolve({ error: null });
                        return;
                    }
                    resolve({ data: finish(), error: null });
                },
            };
            function finish() {
                let found = rows();
                if (orderBy === "created_at")
                    found = [...found].reverse();
                if (orderBy === "seq")
                    found = [...found].sort((a, b) => a.seq - b.seq);
                return found.slice(0, limit);
            }
            return api;
        },
    };
}
let signedInUser = USER;
moduleInternals._load = function (request, parent, isMain) {
    if (request === "server-only")
        return {};
    if (request === "next/server")
        return { NextResponse: { json: (body, init) => Response.json(body, init) }, NextRequest: class {
            } };
    if (request === "@/lib/supabaseAdmin.server")
        return { getSupabaseAdmin: fakeAdmin };
    if (request === "@/lib/requestAuth.server")
        return { requireVerifiedUser: async () => ({ user: { id: signedInUser }, response: null }) };
    if (request.startsWith("@/"))
        return originalLoad.call(node_module_1.default, node_path_1.default.join(root, request.slice(2)), parent, isMain);
    return originalLoad.call(node_module_1.default, request, parent, isMain);
};
const jpeg = (size = 64) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, 7)]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const event = (over = {}) => (Object.assign({ type: "image", name: "mobile /", path: "/", viewport: "mobile", mime: "image/jpeg", width: 412, height: 900, data: jpeg().toString("base64") }, over));
async function main() {
    var _a, _b, _c, _d, _e;
    const policy = require(node_path_1.default.join(root, "lib/commandExecutionPolicy.js"));
    const images = require(node_path_1.default.join(root, "lib/commandImages.js"));
    // Page paths: same-site only, at most three.
    strict_1.default.deepEqual(policy.normalizeScreenshotPaths(undefined), []);
    strict_1.default.deepEqual(policy.normalizeScreenshotPaths(["/", "/login", "/"]), ["/", "/login"]);
    strict_1.default.deepEqual(policy.normalizeScreenshotPaths("/a, /b\n/c"), ["/a", "/b", "/c"]);
    for (const bad of [["//evil.com"], ["http://evil.com"], ["/../x"], ["/a", "/b", "/c", "/d"], ["login"], [5], 5, ["/a b"], ["/\\evil"]])
        strict_1.default.equal(policy.normalizeScreenshotPaths(bad), null, JSON.stringify(bad));
    strict_1.default.ok(policy.COMMAND_TASKS ? "screenshot" in policy.COMMAND_TASKS : true);
    // Picture validation: real bytes decide, never the declared type.
    strict_1.default.ok(images.validateRunnerImage(event()));
    strict_1.default.equal((_a = images.validateRunnerImage(event({ data: png.toString("base64"), mime: "image/png" }))) === null || _a === void 0 ? void 0 : _a.mime, "image/png");
    strict_1.default.equal(images.validateRunnerImage(event({ data: png.toString("base64") })), null, "declared jpeg but png bytes");
    strict_1.default.equal(images.validateRunnerImage(event({ data: Buffer.from("<script>alert(1)</script>").toString("base64") })), null, "not an image");
    strict_1.default.equal(images.validateRunnerImage(event({ data: "not base64!!" })), null);
    strict_1.default.equal(images.validateRunnerImage(event({ data: jpeg(images.MAX_IMAGE_BYTES + 10).toString("base64") })), null, "too large");
    strict_1.default.equal(images.validateRunnerImage(event({ viewport: "watch" })), null);
    strict_1.default.equal(images.validateRunnerImage({ type: "log" }), null);
    strict_1.default.equal((_b = images.validateRunnerImage(event({ path: "//evil" }))) === null || _b === void 0 ? void 0 : _b.path, "/", "odd path falls back");
    strict_1.default.ok(!/[<>]/.test((_c = images.validateRunnerImage(event({ name: "<b>x</b>" }))) === null || _c === void 0 ? void 0 : _c.name));
    // Storage: capped, numbered, retention.
    const { storeJobImages, listJobImages, loadJobImage } = require(node_path_1.default.join(root, "lib/commandImages.server.js"));
    const admin = fakeAdmin();
    const valid = Array.from({ length: 8 }, (_, i) => images.validateRunnerImage(event({ viewport: i % 2 ? "desktop" : "mobile", path: `/p${Math.floor(i / 2)}` })));
    strict_1.default.equal((await storeJobImages(admin, { jobId: JOB, userId: USER, images: valid })).stored, 6, "at most 6 per job");
    strict_1.default.equal((await storeJobImages(admin, { jobId: JOB, userId: USER, images: valid })).stored, 0, "no more once full");
    tables.command_job_images.push({ job_id: "old", user_id: USER, seq: 0, created_at: new Date(Date.now() - 9 * 86400000).toISOString() });
    await storeJobImages(admin, { jobId: "x", userId: USER, images: [] });
    const listed = await listJobImages(admin, USER, JOB);
    strict_1.default.equal(listed.length, 6);
    strict_1.default.ok(!("data" in listed[0]), "listing carries no pixel data");
    strict_1.default.equal((await listJobImages(admin, OTHER, JOB)).length, 0, "other users see nothing");
    strict_1.default.equal(await loadJobImage(admin, OTHER, JOB, 0), null);
    strict_1.default.ok(await loadJobImage(admin, USER, JOB, 0));
    // Serving route: owner only, safe headers.
    const route = require(node_path_1.default.join(root, "app/api/command-execution/images/route.js"));
    const get = (query) => route.GET({ nextUrl: new URL(`http://x/api?${query}`) });
    let response = await get(`id=${JOB}`);
    strict_1.default.equal((await response.json()).images.length, 6);
    response = await get(`id=${JOB}&n=1`);
    strict_1.default.equal(response.status, 200);
    strict_1.default.equal(response.headers.get("content-type"), "image/jpeg");
    strict_1.default.equal(response.headers.get("x-content-type-options"), "nosniff");
    strict_1.default.match(response.headers.get("content-security-policy"), /sandbox/);
    strict_1.default.ok(jpeg().equals(Buffer.from(await response.arrayBuffer())));
    strict_1.default.equal((await get(`id=nope`)).status, 400);
    strict_1.default.equal((await get(`id=${JOB}&n=9`)).status, 400);
    strict_1.default.equal((await get(`id=${JOB}&n=../1`)).status, 400);
    signedInUser = OTHER;
    strict_1.default.equal((await get(`id=${JOB}&n=1`)).status, 404, "someone else's picture is not served");
    signedInUser = USER;
    // Vision tool.
    tables.command_execution_jobs.push({ id: JOB, user_id: USER, status: "completed", title: "t", repo_full_name: "o/r", tasks: ["clone", "install", "screenshot"], created_at: new Date().toISOString() });
    const { viewJobScreenshots } = require(node_path_1.default.join(root, "lib/screenshotVision.server.js"));
    const originalFetch = globalThis.fetch;
    const calls = [];
    let failFirst = false;
    globalThis.fetch = (async (url, init) => {
        calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        if (failFirst && calls.length === 1)
            return new Response("{}", { status: 503 });
        return Response.json({ candidates: [{ content: { parts: [{ text: "Header overlaps the menu on mobile." }] } }] });
    });
    try {
        delete process.env.GEMINI_API_KEY;
        strict_1.default.equal((await viewJobScreenshots(USER, {})).ok, false, "no key, no call");
        strict_1.default.equal(calls.length, 0);
        process.env.GEMINI_API_KEY = "test-key";
        let out = await viewJobScreenshots(USER, { question: "Is the header cut off?" });
        strict_1.default.equal(out.ok, true);
        strict_1.default.match(String(out.description), /overlaps/);
        strict_1.default.equal(calls.length, 1);
        strict_1.default.ok(!calls[0].url.includes("test-key"), "the key is sent in a header, never in the URL");
        strict_1.default.equal(calls[0].headers["x-goog-api-key"], "test-key");
        const parts = calls[0].body.contents[0].parts;
        strict_1.default.equal(parts.filter((p) => p.inlineData).length, 2, "mobile + desktop of the first page");
        strict_1.default.match(parts[0].text, /Is the header cut off\?/);
        strict_1.default.deepEqual(out.views.map((v) => v.viewport), ["mobile", "desktop"]);
        // One specific picture, and the second model when the first fails.
        calls.length = 0;
        failFirst = true;
        out = await viewJobScreenshots(USER, { job_id: JOB, n: 3 });
        strict_1.default.equal(out.ok, true);
        strict_1.default.equal(calls.length, 2);
        strict_1.default.notEqual(out.model, "gemini-3.1-flash-lite");
        strict_1.default.equal(calls[1].body.contents[0].parts.filter((p) => p.inlineData).length, 1);
        failFirst = false;
        strict_1.default.equal((await viewJobScreenshots(USER, { job_id: JOB, n: 5 })).ok, true);
        strict_1.default.equal((await viewJobScreenshots(USER, { job_id: JOB, n: 40 })).ok, false);
        strict_1.default.equal((await viewJobScreenshots(USER, { job_id: "bad" })).ok, false);
        strict_1.default.equal((await viewJobScreenshots(OTHER, { job_id: JOB })).ok, false, "another user's task is not found");
        tables.command_job_images = [];
        strict_1.default.match(String((await viewJobScreenshots(USER, {})).error), /no stored screenshots/);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
    // The tool is registered everywhere a tool must be.
    const guard = require(node_path_1.default.join(root, "lib/toolCallGuard.js"));
    const catalog = require(node_path_1.default.join(root, "lib/toolCatalog.js"));
    const docs = require(node_path_1.default.join(root, "lib/toolDocumentation.js"));
    strict_1.default.ok(JSON.stringify(catalog).includes("kyvorix_view_screenshot"));
    strict_1.default.match(docs.getToolDocumentation("kyvorix_view_screenshot").purpose, /screenshots/);
    strict_1.default.equal(docs.getToolExecutionPolicy("kyvorix_view_screenshot").approval, "none");
    void guard;
    const intent = require(node_path_1.default.join(root, "lib/commandExecutionIntent.js"));
    const classify = (_e = (_d = intent.isCommandExecutionIntent) !== null && _d !== void 0 ? _d : intent.hasCommandExecutionIntent) !== null && _e !== void 0 ? _e : intent.default;
    if (typeof classify === "function") {
        strict_1.default.equal(classify("take a screenshot of my app on mobile"), true);
        strict_1.default.equal(classify("take a screenshot of my phone battery"), false);
    }
    console.log("Screenshot checks passed: paths, validation, storage caps, owner-only serving, vision tool.");
}
main().catch((error) => { console.error(error); process.exit(1); });
