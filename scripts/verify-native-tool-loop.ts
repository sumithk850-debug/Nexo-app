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
  "@/lib/supabaseAdmin.server": { getSupabaseAdmin: () => fakeAdmin },
  "@/lib/githubApp.server": { githubApiHeaders: (token: string) => ({ Authorization: "Bearer " + token }), resolveGithubConnectionCredential: async () => ({ token: "gh-token" }) },
  "@/lib/supabaseClient.server": { SupabaseClient: class {} },
  "@/lib/vercelClient.server": { getVercelConnection: async () => null, listAccessibleVercelProjects: async () => ({ projects: [] }), VercelClient: class {} },
  "@/lib/wikipediaGate.server": { getWikipediaEnabled: async () => false },
  "@/lib/wikipedia.server": { searchWikipediaWithVerifiedArticles: async () => [] },
  "@/lib/urlReader.server": { readPublicPage: async () => ({ ok: false }) },
  "@/lib/githubPublic.server": { githubPublicRepo: async () => ({}), githubSearchRepositories: async () => ({}) },
  "@/lib/tavily.server": { searchAndReadWithTavily: async () => ({}) },
  "@/lib/commandExecution.server": { queueCommandExecutionForUser: async () => ({}), CommandExecutionError: FakeCommandExecutionError },
  "@/lib/commandStatus.server": { queryCommandJobs: async () => ({ data: null, error: null }), refreshCommandJobFromGithub: async (_u: string, job: unknown) => job },
  "@/lib/commandApprovalStore.server": { cancelPendingApprovals: async () => {}, getPendingApproval: async () => null },
  "@/lib/progressStream.server": { TASK_SUMMARY_RULE: "" },
};
internals._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request in stubs) return stubs[request];
  if (request.startsWith("@/")) return originalLoad.call(Module, path.join(root, request.slice(2)), parent, isMain);
  return originalLoad.call(Module, request, parent, isMain);
};

type Scenario = { file: string | null; githubStatus: number; fileText: string };
let scenario: Scenario = { file: "a.ts", githubStatus: 200, fileText: "hello" };
let modelCalls = 0;
let githubCalls: string[] = [];
let readOffsets: unknown[] = [];

function toolCallResponse(args: Record<string, unknown>) {
  return Response.json({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "github_read_file", arguments: JSON.stringify(args) } }] } }] });
}
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = String(input);
  if (url.includes("openrouter.ai")) {
    modelCalls += 1;
    const body = JSON.parse(String(init?.body ?? "{}"));
    const hasToolResult = (body.messages ?? []).some((m: { role: string }) => m.role === "tool");
    if (!hasToolResult && scenario.file) return toolCallResponse({ path: scenario.file });
    return Response.json({ choices: [{ message: { role: "assistant", content: "done" } }] });
  }
  if (url.startsWith("https://api.github.com/repos/me/app/contents/")) {
    githubCalls.push(url);
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (scenario.githubStatus !== 200) return Response.json({ message: "x" }, { status: scenario.githubStatus });
    return Response.json({ type: "file", encoding: "base64", sha: "a".repeat(40), size: scenario.fileText.length, content: Buffer.from(scenario.fileText).toString("base64") });
  }
  return new Response("{}", { status: 599 });
}) as typeof fetch;
process.env.OPENROUTER_API_KEY = "k";

async function run(emitThrows = false) {
  const { runNativeToolLoop } = require(path.join(root, "lib/nativeTools.server.js"));
  const events: Array<{ phase: string; operation: string; summary: string; actionId: string }> = [];
  const timeline: string[] = [];
  const result = await runNativeToolLoop({
    provider: "openrouter", model: "m", systemPrompt: "s", userId: "u1", githubEnabled: true, openRouterApiKey: "k", maxRounds: 3,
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
  assert.equal(out.result.githubActivities[0].state, "success");
  assert.ok(out.result.contextBlock.includes("export const a = 1;"));
  assert.ok(githubCalls.length >= 1);

  // 2. A listener that throws (client disconnected) must not break the read.
  out = await run(true);
  assert.equal(out.result.githubActivities[0].state, "success");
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
  assert.equal(out.result.githubActivities[0].state, "success");
  assert.match(out.result.githubActivities[0].summary, /more remains/);

  console.log("Native tool loop behavior checks passed: live lifecycle order, disconnect safety, failure reasons, chunked reads.");
}
main().catch((error) => { console.error(error); process.exit(1); });
