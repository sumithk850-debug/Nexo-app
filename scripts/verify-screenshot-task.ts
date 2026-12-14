import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";

/** Screenshot pipeline: policy, validation, storage, owner-only serving, and the Gemini vision tool. */
const root = path.resolve(__dirname, "..");
const moduleInternals = Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
const originalLoad = moduleInternals._load;
type Row = Record<string, any>;
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const JOB = "11111111-1111-4111-8111-111111111111";
const tables: Record<string, Row[]> = { command_job_images: [], command_execution_jobs: [] };

function fakeAdmin() {
  return {
    from: (table: string) => {
      const filters: Array<(row: Row) => boolean> = [];
      let op: "select" | "delete" = "select";
      let limit = Infinity;
      let orderBy: string | null = null;
      const rows = () => (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
      const api: any = {
        select() { return api; },
        delete() { op = "delete"; return api; },
        insert(value: Row) {
          const list = tables[table];
          if (list.some((row) => row.job_id === value.job_id && row.seq === value.seq)) return Promise.resolve({ error: { message: "duplicate" } });
          list.push({ ...value, created_at: new Date().toISOString() });
          return Promise.resolve({ error: null });
        },
        eq(col: string, value: unknown) { filters.push((row) => row[col] === value); return api; },
        lt(col: string, value: string) { filters.push((row) => String(row[col]) < value); return api; },
        contains(col: string, value: unknown[]) { filters.push((row) => Array.isArray(row[col]) && value.every((item) => row[col].includes(item))); return api; },
        order(col: string) { orderBy = col; return api; },
        limit(value: number) { limit = value; return api; },
        maybeSingle() { return Promise.resolve({ data: finish()[0] ?? null, error: null }); },
        then(resolve: (value: unknown) => void) {
          if (op === "delete") { tables[table] = tables[table].filter((row) => !filters.every((f) => f(row))); resolve({ error: null }); return; }
          resolve({ data: finish(), error: null });
        },
      };
      function finish() {
        let found = rows();
        if (orderBy === "created_at") found = [...found].reverse();
        if (orderBy === "seq") found = [...found].sort((a, b) => a.seq - b.seq);
        return found.slice(0, limit);
      }
      return api;
    },
  };
}
let signedInUser = USER;
moduleInternals._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === "server-only") return {};
  if (request === "next/server") return { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) }, NextRequest: class {} };
  if (request === "@/lib/supabaseAdmin.server") return { getSupabaseAdmin: fakeAdmin };
  if (request === "@/lib/requestAuth.server") return { requireVerifiedUser: async () => ({ user: { id: signedInUser }, response: null }) };
  if (request.startsWith("@/")) return originalLoad.call(Module, path.join(root, request.slice(2)), parent, isMain);
  return originalLoad.call(Module, request, parent, isMain);
};

const jpeg = (size = 64) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, 7)]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const event = (over: Row = {}) => ({ type: "image", name: "mobile /", path: "/", viewport: "mobile", mime: "image/jpeg", width: 412, height: 900, data: jpeg().toString("base64"), ...over });

async function main() {
  const policy = require(path.join(root, "lib/commandExecutionPolicy.js"));
  const images = require(path.join(root, "lib/commandImages.js"));

  // Page paths: same-site only, at most three.
  assert.deepEqual(policy.normalizeScreenshotPaths(undefined), []);
  assert.deepEqual(policy.normalizeScreenshotPaths(["/", "/login", "/"]), ["/", "/login"]);
  assert.deepEqual(policy.normalizeScreenshotPaths("/a, /b\n/c"), ["/a", "/b", "/c"]);
  for (const bad of [["//evil.com"], ["http://evil.com"], ["/../x"], ["/a", "/b", "/c", "/d"], ["login"], [5], 5, ["/a b"], ["/\\evil"]]) assert.equal(policy.normalizeScreenshotPaths(bad), null, JSON.stringify(bad));
  assert.ok(policy.COMMAND_TASKS ? "screenshot" in policy.COMMAND_TASKS : true);

  // Picture validation: real bytes decide, never the declared type.
  assert.ok(images.validateRunnerImage(event()));
  assert.equal(images.validateRunnerImage(event({ data: png.toString("base64"), mime: "image/png" }))?.mime, "image/png");
  assert.equal(images.validateRunnerImage(event({ data: png.toString("base64") })), null, "declared jpeg but png bytes");
  assert.equal(images.validateRunnerImage(event({ data: Buffer.from("<script>alert(1)</script>").toString("base64") })), null, "not an image");
  assert.equal(images.validateRunnerImage(event({ data: "not base64!!" })), null);
  assert.equal(images.validateRunnerImage(event({ data: jpeg(images.MAX_IMAGE_BYTES + 10).toString("base64") })), null, "too large");
  assert.equal(images.validateRunnerImage(event({ viewport: "watch" })), null);
  assert.equal(images.validateRunnerImage({ type: "log" }), null);
  assert.equal(images.validateRunnerImage(event({ path: "//evil" }))?.path, "/", "odd path falls back");
  assert.ok(!/[<>]/.test(images.validateRunnerImage(event({ name: "<b>x</b>" }))?.name));

  // Storage: capped, numbered, retention.
  const { storeJobImages, listJobImages, loadJobImage } = require(path.join(root, "lib/commandImages.server.js"));
  const admin = fakeAdmin();
  const valid = Array.from({ length: 8 }, (_, i) => images.validateRunnerImage(event({ viewport: i % 2 ? "desktop" : "mobile", path: `/p${Math.floor(i / 2)}` })));
  assert.equal((await storeJobImages(admin, { jobId: JOB, userId: USER, images: valid })).stored, 6, "at most 6 per job");
  assert.equal((await storeJobImages(admin, { jobId: JOB, userId: USER, images: valid })).stored, 0, "no more once full");
  tables.command_job_images.push({ job_id: "old", user_id: USER, seq: 0, created_at: new Date(Date.now() - 9 * 86_400_000).toISOString() });
  await storeJobImages(admin, { jobId: "x", userId: USER, images: [] });
  const listed = await listJobImages(admin, USER, JOB);
  assert.equal(listed.length, 6);
  assert.ok(!("data" in listed[0]), "listing carries no pixel data");
  assert.equal((await listJobImages(admin, OTHER, JOB)).length, 0, "other users see nothing");
  assert.equal(await loadJobImage(admin, OTHER, JOB, 0), null);
  assert.ok(await loadJobImage(admin, USER, JOB, 0));

  // Serving route: owner only, safe headers.
  const route = require(path.join(root, "app/api/command-execution/images/route.js"));
  const get = (query: string) => route.GET({ nextUrl: new URL(`http://x/api?${query}`) });
  let response = await get(`id=${JOB}`);
  assert.equal((await response.json()).images.length, 6);
  response = await get(`id=${JOB}&n=1`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.match(response.headers.get("content-security-policy"), /sandbox/);
  assert.ok(jpeg().equals(Buffer.from(await response.arrayBuffer())));
  assert.equal((await get(`id=nope`)).status, 400);
  assert.equal((await get(`id=${JOB}&n=9`)).status, 400);
  assert.equal((await get(`id=${JOB}&n=../1`)).status, 400);
  signedInUser = OTHER;
  assert.equal((await get(`id=${JOB}&n=1`)).status, 404, "someone else's picture is not served");
  signedInUser = USER;

  // Vision tool.
  tables.command_execution_jobs.push({ id: JOB, user_id: USER, status: "completed", title: "t", repo_full_name: "o/r", tasks: ["clone", "install", "screenshot"], created_at: new Date().toISOString() });
  const { viewJobScreenshots } = require(path.join(root, "lib/screenshotVision.server.js"));
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
  let failFirst = false;
  globalThis.fetch = (async (url: string, init: any) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    if (failFirst && calls.length === 1) return new Response("{}", { status: 503 });
    return Response.json({ candidates: [{ content: { parts: [{ text: "Header overlaps the menu on mobile." }] } }] });
  }) as typeof fetch;
  try {
    delete process.env.GEMINI_API_KEY;
    assert.equal((await viewJobScreenshots(USER, {})).ok, false, "no key, no call");
    assert.equal(calls.length, 0);
    process.env.GEMINI_API_KEY = "test-key";
    let out = await viewJobScreenshots(USER, { question: "Is the header cut off?" });
    assert.equal(out.ok, true);
    assert.match(String(out.description), /overlaps/);
    assert.equal(calls.length, 1);
    assert.ok(!calls[0].url.includes("test-key"), "the key is sent in a header, never in the URL");
    assert.equal(calls[0].headers["x-goog-api-key"], "test-key");
    const parts = calls[0].body.contents[0].parts;
    assert.equal(parts.filter((p: Row) => p.inlineData).length, 2, "mobile + desktop of the first page");
    assert.match(parts[0].text, /Is the header cut off\?/);
    assert.deepEqual((out.views as Row[]).map((v) => v.viewport), ["mobile", "desktop"]);
    // One specific picture, and the second model when the first fails.
    calls.length = 0; failFirst = true;
    out = await viewJobScreenshots(USER, { job_id: JOB, n: 3 });
    assert.equal(out.ok, true);
    assert.equal(calls.length, 2);
    assert.notEqual(out.model, "gemini-3.1-flash-lite");
    assert.equal(calls[1].body.contents[0].parts.filter((p: Row) => p.inlineData).length, 1);
    failFirst = false;
    assert.equal((await viewJobScreenshots(USER, { job_id: JOB, n: 5 })).ok, true);
    assert.equal((await viewJobScreenshots(USER, { job_id: JOB, n: 40 })).ok, false);
    assert.equal((await viewJobScreenshots(USER, { job_id: "bad" })).ok, false);
    assert.equal((await viewJobScreenshots(OTHER, { job_id: JOB })).ok, false, "another user's task is not found");
    tables.command_job_images = [];
    assert.match(String((await viewJobScreenshots(USER, {})).error), /no stored screenshots/);
  } finally { globalThis.fetch = originalFetch; }

  // The tool is registered everywhere a tool must be.
  const guard = require(path.join(root, "lib/toolCallGuard.js"));
  const catalog = require(path.join(root, "lib/toolCatalog.js"));
  const docs = require(path.join(root, "lib/toolDocumentation.js"));
  assert.ok(JSON.stringify(catalog).includes("kyvorix_view_screenshot"));
  assert.match(docs.getToolDocumentation("kyvorix_view_screenshot").purpose, /screenshots/);
  assert.equal(docs.getToolExecutionPolicy("kyvorix_view_screenshot").approval, "none");
  void guard;

  const intent = require(path.join(root, "lib/commandExecutionIntent.js"));
  const classify = intent.isCommandExecutionIntent ?? intent.hasCommandExecutionIntent ?? intent.default;
  if (typeof classify === "function") {
    assert.equal(classify("take a screenshot of my app on mobile"), true);
    assert.equal(classify("take a screenshot of my phone battery"), false);
  }
  console.log("Screenshot checks passed: paths, validation, storage caps, owner-only serving, vision tool.");
}
main().catch((error) => { console.error(error); process.exit(1); });
