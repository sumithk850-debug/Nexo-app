import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";

/**
 * Behavioral test of the live tool loop with the model provider and GitHub replaced by fakes:
 * the card must be "running" while the file is read, end "succeeded" only after the result was
 * checked, long files must come back in chunks, and failures must end red with their reason.
 */
const root = path.resolve(__dirname, "..");
const internals = Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
const originalLoad = internals._load;

class FakeCommandExecutionError extends Error {}
const fakeAdmin = {
  from(table: string) {
    const builder: any = {
      select: () => builder, eq: () => builder, order: () => builder, limit: () => builder,
      maybeSingle: async () => ({ data: table === "github_connections" ? { selected_repo: "me/app", installation_id: 1, access_token: "enc" } : null, error: null }),
    };
    return builder;
  },
};
const stubs: Record<string, unknown> = {
  "server-only": {},
  "@/lib/runGuard.server": { turnRequiresRun: async () => mustRunVerdict },
  "@/lib/supabaseAdmin.server": { getSupabaseAdmin: () => fakeAdmin },
  "@/lib/githubApp.server": { createInstallationAccessToken: async () => ({ token: "gh-token-scoped", expiresAt: "2099-01-01T00:00:00Z" }), githubApiHeaders: (token: string) => ({ Authorization: "Bearer " + token }), resolveGithubConnectionCredential: async () => ({ token: "gh-token", source: "github-app" }) },
  "@/lib/supabaseClient.server": { SupabaseClient: class {} },
  "@/lib/vercelClient.server": { getVercelConnection: async () => null, listAccessibleVercelProjects: async () => ({ projects: [] }), VercelClient: class {} },
  "@/lib/wikipediaGate.server": { getWikipediaEnabled: async () => false },
  "@/lib/wikipedia.server": { searchWikipediaWithVerifiedArticles: async () => [] },
  "@/lib/urlReader.server": { readPublicPage: async () => ({ ok: false }) },
  "@/lib/githubPublic.server": { githubPublicRepo: async () => ({}), githubSearchRepositories: async () => ({}) },
  "@/lib/tavily.server": { searchAndReadWithTavily: async () => ({}), searchImagesWithTavily: async () => ({ ok: true, query: "", images: [], videos: [] }) },
  "@/lib/imageCheck.server": { checkImages: async (_s: string, images: unknown[]) => ({ images, checked: 0 }) },
  "@/lib/commandExecution.server": { queueCommandExecutionForUser: async () => ({ job: { id: "11111111-1111-4111-8111-111111111111", status: "queued" } }), CommandExecutionError: FakeCommandExecutionError },
  "@/lib/commandStatus.server": { queryCommandJobs: async () => ({ data: scenario.run ? { id: JOB, status: scenario.run, tasks: ["build"], progress: scenario.run === "failed" ? [{ name: "build", conclusion: "failure" }] : [], log_tail: "a.ts(1,1): error" } : null, error: null }), refreshCommandJobFromGithub: async (_u: string, job: unknown) => job },
  "@/lib/commandApprovalStore.server": { cancelPendingApprovals: async () => {}, getPendingApproval: async () => null },
  "@/lib/progressStream.server": { TASK_SUMMARY_RULE: "" },
};
internals._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request in stubs) return stubs[request];
  if (request.startsWith("@/")) return originalLoad.call(Module, path.join(root, request.slice(2)), parent, isMain);
  return originalLoad.call(Module, request, parent, isMain);
};

type Scenario = { file: string | null; githubStatus: number; fileText: string; batch?: string[]; perFile?: (path: string) => string; followReminder?: boolean; run?: "failed" | "running" };
let scenario: Scenario = { file: "a.ts", githubStatus: 200, fileText: "hello" };
let modelCalls = 0;
let githubCalls: string[] = [];
let readOffsets: unknown[] = [];
const JOB = "11111111-1111-4111-8111-111111111111";
let offered: string[][] = [];
let mustRunVerdict = false;
let guard: "announce" | "obeys" | "refuses" | null = null;
let choices: string[] = [];

function toolCallResponse(args: Record<string, unknown>, name = "github_read_file") {
  return Response.json({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });
}
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = String(input);
  if (url.includes("openrouter.ai")) {
    modelCalls += 1;
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (guard) {
      choices.push(body.tool_choice);
      const done = (body.messages ?? []).some((m: { role: string }) => m.role === "tool");
      const text = Response.json({ choices: [{ message: { role: "assistant", content: "I am starting to clone your repository." } }] });
      if (done || body.tool_choice !== "required" || guard === "announce") return text;
      if (guard === "refuses") return toolCallResponse({ message: "Which repository?" }, "kyvorix_cannot_run");
      return toolCallResponse({ tasks: ["clone"] }, "kyvorix_run_development_tasks");
    }
    if (scenario.run) {
      const done = (body.messages ?? []).filter((m: { role: string }) => m.role === "tool").length;
      offered.push((body.tools ?? []).map((t: { function: { name: string } }) => t.function.name));
      if (done === 0) return toolCallResponse({ tasks: ["build"] }, "kyvorix_run_development_tasks");
      if (done === 1 || scenario.run === "running") return done < 3 ? toolCallResponse({ job_id: JOB, wait_seconds: 0 }, "kyvorix_get_development_task_status") : Response.json({ choices: [{ message: { role: "assistant", content: "still running" } }] });
      if (done === 2) return toolCallResponse({ path: "a.ts" });
      return Response.json({ choices: [{ message: { role: "assistant", content: "done" } }] });
    }
    const hasToolResult = (body.messages ?? []).some((m: { role: string }) => m.role === "tool");
    const last = (body.messages ?? []).at(-1) as { role: string; content?: string } | undefined;
    const wanted = scenario.followReminder && last?.role === "user" ? /only partly read[\s\S]*?offset (\d+)/.exec(last.content ?? "") : null;
    if (wanted) return toolCallResponse({ path: scenario.file, offset: Number(wanted[1]) });
    if (!hasToolResult && scenario.batch) return toolCallResponse({ paths: scenario.batch }, "github_read_files");
    if (!hasToolResult && scenario.file) return toolCallResponse({ path: scenario.file });
    return Response.json({ choices: [{ message: { role: "assistant", content: "done" } }] });
  }
  // Provider-readiness preflight must see the selected repository as accessible.
  if (url === "https://api.github.com/repos/me/app") {
    return Response.json({ id: 123, full_name: "me/app", permissions: { contents: "read" } });
  }
  if (url.startsWith("https://api.github.com/repos/me/app/contents/")) {
    githubCalls.push(url);
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (scenario.githubStatus !== 200) return Response.json({ message: "x" }, { status: scenario.githubStatus });
    const requestedPath = decodeURIComponent(url.split("/contents/")[1] ?? "");
    const text = scenario.perFile ? scenario.perFile(requestedPath) : scenario.fileText;
    if (text === "__missing__") return Response.json({ message: "Not Found" }, { status: 404 });
    return Response.json({ type: "file", encoding: "base64", sha: "a".repeat(40), size: text.length, content: Buffer.from(text).toString("base64") });
  }
  return new Response("{}", { status: 599 });
}) as typeof fetch;
process.env.OPENROUTER_API_KEY = "k";

async function run(emitThrows = false) {
  const { runNativeToolLoop } = require(path.join(root, "lib/nativeTools.server.js"));
  const events: Array<{ phase: string; operation: string; summary: string; actionId: string }> = [];
  const timeline: string[] = [];
  const result = await runNativeToolLoop({
    provider: "openrouter", model: "m", capabilityModelId: "craft-v3", systemPrompt: "s", userId: "u1", githubEnabled: true, openRouterApiKey: "k", maxRounds: 3,
    messages: [{ role: "user", content: "read the file a.ts from my repo" }],
    onActionEvent: (event: { phase: string; operation: string; summary: string; actionId: string }) => {
      events.push(event); timeline.push(event.phase + ":" + event.operation);
      if (emitThrows) throw new Error("client went away");
    },
  });
  return { result, events, timeline };
}

async function main() {
  // 1. Happy path: calling -> checking -> verified, strictly in order, and the card ends green.
  scenario = { file: "a.ts", githubStatus: 200, fileText: "export const a = 1;\n" };
  let out = await run();
  const phases = out.events.filter((e) => e.operation === "github_read_file").map((e) => e.phase);
  assert.deepEqual(phases.filter((p) => p !== "queued"), ["running", "verifying", "succeeded"], "live card must run, check, then succeed");
  assert.equal(out.result.githubActivities[0].state, "success", JSON.stringify({ activities: out.result.githubActivities, context: out.result.contextBlock.slice(0, 1200), githubCalls }));
  assert.ok(out.result.contextBlock.includes("export const a = 1;"));
  assert.ok(githubCalls.length >= 1);

  // 2. A listener that throws (client disconnected) must not break the read.
  out = await run(true);
  assert.equal(out.result.githubActivities[0].state, "success", JSON.stringify({ activities: out.result.githubActivities, context: out.result.contextBlock.slice(0, 1600), githubCalls, events: out.events }));
  assert.ok(out.result.contextBlock.includes("export const a = 1;"));

  // 3. Failure: GitHub says 404 -> the card fails with a readable reason, the model is told it failed.
  scenario = { file: "missing.ts", githubStatus: 404, fileText: "" };
  out = await run();
  const finalEvent = out.events.filter((e) => e.operation === "github_read_file").at(-1)!;
  assert.equal(finalEvent.phase, "failed");
  assert.match(finalEvent.summary, /not found/i);
  assert.equal(out.result.githubActivities[0].state, "error");

  // 4. A long file comes back in chunks with hasMore/nextOffset instead of being silently cut.
  scenario = { file: "big.ts", githubStatus: 200, fileText: "line of code;\n".repeat(2_000) };
  out = await run();
  const ctx = out.result.contextBlock;
  assert.match(ctx, /"hasMore":true/);
  assert.match(ctx, /"nextOffset":\d+/);
  assert.match(ctx, /"totalChars":28000/);
  assert.equal(out.result.githubActivities[0].state, "success", JSON.stringify({case:"chunked-read",activities:out.result.githubActivities,context:out.result.contextBlock.slice(0,1800),githubCalls}));
  assert.match(out.result.githubActivities[0].summary, /more remains/);

  // 5. Whole-repository read: 25 files in one call, in order, one card, everything small is complete.
  const names = Array.from({ length: 25 }, (_, i) => "src/f" + i + ".ts");
  scenario = { file: null, githubStatus: 200, fileText: "", batch: names, perFile: (p) => p === "src/f7.ts" ? "__missing__" : "export const v = '" + p + "';\n" };
  githubCalls = [];
  out = await run();
  const batchPhases = out.events.filter((e) => e.operation === "github_read_files").map((e) => e.phase).filter((p) => p !== "queued");
  assert.deepEqual(batchPhases, ["running", "verifying", "succeeded"], JSON.stringify({case:"batch-phases",batchPhases,events:out.events,context:out.result.contextBlock.slice(0,1800)}));
  assert.equal(githubCalls.length, 25, JSON.stringify({case:"batch-count",count:githubCalls.length,events:out.events,context:out.result.contextBlock.slice(0,1800)}));
  assert.match(out.result.contextBlock, /"read":24/, JSON.stringify({case:"batch-read-count",context:out.result.contextBlock.slice(0,5000)}));
  assert.match(out.result.contextBlock, /src\/f24\.ts/);
  assert.match(out.result.contextBlock, /not found/i, "the missing file is reported, not hidden");
  assert.ok(!/incompletePaths/.test(out.result.contextBlock), "small files all fit the budget");

  // 6. Big files: the shared budget is respected, long/skipped files are listed so the model can ask again.
  scenario = { file: null, githubStatus: 200, fileText: "", batch: names, perFile: () => "const x = 1; // padding\n".repeat(1_000) };
  out = await run();
  assert.match(out.result.contextBlock, /incompletePaths/);
  assert.match(out.result.contextBlock, /"skipped":true/);
  assert.ok(out.result.contextBlock.length < 140_000, "context stays bounded");
  assert.equal(out.events.filter((e) => e.operation === "github_read_files").at(-1)!.phase, "succeeded");

  // 7. A file left half read is continued when the model asks for it, and the server reports the coverage.
  scenario = { file: "big.ts", githubStatus: 200, fileText: "const x = 1; // padding\n".repeat(1_500), followReminder: true };
  out = await run();
  assert.match(out.result.contextBlock, /big\.ts: fully read \(1500 lines\)/, out.result.contextBlock.slice(-1500));

  // 8. If the model stops early, the unread lines are named.
  scenario = { file: "big.ts", githubStatus: 200, fileText: "const x = 1; // padding\n".repeat(1_500) };
  out = await run();
  assert.match(out.result.contextBlock, /big\.ts: PARTLY read, lines 1-\d+ of 1500; NOT read: lines \d+-1500/, out.result.contextBlock.slice(-1500));

  // 9. A failed run can be investigated in the same request, and the verdict comes from the runner.
  offered = [];
  scenario = { file: "a.ts", githubStatus: 200, fileText: "hello", run: "failed" };
  out = await run();
  assert.match(out.result.contextBlock, /DID NOT PASS \(failed, failed step: build\)/, out.result.contextBlock.slice(-2000));
  assert.match(out.result.contextBlock, /a\.ts: fully read/);
  assert.deepEqual(offered[1], ["kyvorix_get_development_task_status"], "only the status check while the run is going");
  assert.ok(offered[2].includes("github_read_file"), "tools come back after the run finishes");

  // 10. A run still going when the request ends stays open for the follow-up request.
  offered = [];
  scenario = { file: null, githubStatus: 200, fileText: "", run: "running" };
  out = await run();
  assert.match(out.result.contextBlock, /NOT FINISHED/);
  assert.match(out.result.unfinishedPlan?.[0]?.title ?? "", /11111111-1111-4111-8111-111111111111/);

  // 11. A reply that only announces a run is rejected, and the call is forced.
  scenario = { file: null, githubStatus: 200, fileText: "" };
  mustRunVerdict = true;
  guard = "obeys"; choices = [];
  out = await run();
  assert.deepEqual(choices.slice(0, 2), ["auto", "required"]);
  assert.ok(out.result.usedTools.includes("kyvorix_run_development_tasks"), "the announced run really starts");
  assert.equal(out.result.notRun, undefined);

  // 12. A model that keeps announcing never gets its words shown: the server marks the run as not started.
  guard = "announce"; choices = [];
  out = await run();
  assert.deepEqual(out.result.notRun, { message: "" });
  assert.ok(!out.result.usedTools.includes("kyvorix_run_development_tasks"));

  // 13. When it truly cannot run, only its question is shown.
  guard = "refuses";
  out = await run();
  assert.deepEqual(out.result.notRun, { message: "Which repository?" });

  // 14. An ordinary answer is left alone.
  mustRunVerdict = false; guard = "announce";
  out = await run();
  assert.equal(out.result.notRun, undefined);
  guard = null;

  console.log("Native tool loop behavior checks passed: live lifecycle order, disconnect safety, failure reasons, chunked reads.");
}
main().catch((error) => { console.error(error); process.exit(1); });
