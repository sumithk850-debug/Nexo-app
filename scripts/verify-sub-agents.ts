import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildDeterministicSubTasks,
  clampSubAgentCount,
  computeSubAgentBudget,
  formatSubAgentRunningStatus,
  MAX_PARALLEL_SUB_AGENTS,
  MIN_PARALLEL_SUB_AGENTS,
  normalizePlannedSubTasks,
  shouldUseParallelSubAgents,
  SUB_AGENT_MAX_DURATION_SECONDS,
  SUB_AGENT_RUNNING_LABEL,
} from "../lib/subAgentContract";
import { progressLabel, summarizeProgress, parseProgressSnapshot } from "../lib/progressSteps";
import { buildActivityRows } from "../lib/activityTimeline";

function read(path: string): string {
  return readFileSync(path, "utf8");
}

// 1. Activation rules
assert.equal(shouldUseParallelSubAgents("hi"), false);
assert.equal(shouldUseParallelSubAgents("Can you audit this entire repository for security issues and architecture bottlenecks?"), true);
assert.equal(shouldUseParallelSubAgents("Research and compare 3 database options:\n1. Postgres\n2. MySQL\n3. SQLite\nInclude benchmarks."), true);
assert.equal(shouldUseParallelSubAgents("මෙම සම්පූර්ණ repository එක ගැඹුරින් පරීක්ෂා කරන්න"), true);
assert.equal(shouldUseParallelSubAgents("hello world task", { explicitToggle: true }), true);
assert.equal(shouldUseParallelSubAgents("audit the entire repo", { isAutomaticContinuation: true, explicitToggle: true }), false);
assert.equal(shouldUseParallelSubAgents("audit the entire repo", { answerNow: true, explicitToggle: true }), false);
assert.equal(shouldUseParallelSubAgents("Compare serverless cold starts across providers", { mode: "research" }), true);

// 2. Task splitting & budget math
const fallbackTasks = buildDeterministicSubTasks("Audit repository security and performance", 4);
assert.equal(fallbackTasks.length, 4);
assert.ok(fallbackTasks.every((t, idx) => t.id === `subagent-${idx + 1}` && t.title.length > 0 && t.instruction.length > 0));

const normalized = normalizePlannedSubTasks(
  [
    { title: "Auth & RLS Review", focus: "Inspect auth and Supabase policies", instruction: "Review auth and RLS." },
    { title: "API Latency Audit", focus: "Inspect route handlers", instruction: "Review route latency." },
    { title: "Frontend State Audit", focus: "Inspect React state", instruction: "Review React rendering." },
  ],
  "Audit repo",
  MAX_PARALLEL_SUB_AGENTS,
);
assert.equal(normalized.length, 3);
assert.equal(normalized[0].id, "subagent-1");
assert.equal(clampSubAgentCount(99), MAX_PARALLEL_SUB_AGENTS);
assert.equal(clampSubAgentCount(0), MIN_PARALLEL_SUB_AGENTS);
assert.equal(computeSubAgentBudget(10_000, 5), 1300);

// 3. English "Sub-agent is running" status & timeline representation
assert.equal(SUB_AGENT_RUNNING_LABEL, "Sub-agent is running");
assert.equal(formatSubAgentRunningStatus("Auth & RLS Review", 3), "Sub-agent is running (3 active) · Auth & RLS Review");
assert.equal(progressLabel("subagent", "en"), "Sub-agent is running");
assert.equal(progressLabel("subagent", "si"), "Sub-agent is running");

const snap = parseProgressSnapshot({
  lang: "si",
  steps: [
    { id: "subagent-1", key: "subagent", label: "Sub-agent is running", detail: "Auth & RLS Review", status: "running", startedAt: 1000 },
    { id: "subagent-2", key: "subagent", label: "Sub-agent is running", detail: "API Latency Audit", status: "done", startedAt: 1000, endedAt: 4200 },
  ],
});
assert.ok(snap && snap.steps.length === 2);
const summary = summarizeProgress(snap, true, "si", 5000);
assert.equal(summary.label, "Sub-agent is running · Auth & RLS Review");
const rows = buildActivityRows(snap, []);
assert.equal(rows[0]?.kind, "subagent");
assert.equal(rows[0]?.title, "Sub-agent is running");
assert.equal(rows[0]?.target, "Auth & RLS Review");
assert.equal(rows[1]?.title, "Sub-agent completed");

// 4. Route, Vercel config, and Mission Worker invariants
const subAgentRoute = read("app/api/internal/sub-agent/route.ts");
const chatRoute = read("app/api/chat/route.ts");
const missionWorker = read("app/api/internal/mission-worker/route.ts");
const orchestrator = read("lib/subAgentOrchestrator.server.ts");
const vercelJson = JSON.parse(read("vercel.json"));

assert.ok(subAgentRoute.includes(`export const maxDuration = ${SUB_AGENT_MAX_DURATION_SECONDS};`), "sub-agent route must export maxDuration = 300");
assert.ok(subAgentRoute.includes("verifySubAgentToken"), "sub-agent route must enforce HMAC auth");
assert.equal(vercelJson.functions["app/api/internal/sub-agent/route.ts"]?.maxDuration, 300, "vercel.json must allocate 300s to sub-agent route");
assert.ok(orchestrator.includes("Promise.allSettled"), "orchestrator must fan out sub-agents in parallel");
assert.ok(chatRoute.includes("runParallelSubAgents"), "chat route must integrate parallel sub-agents");
assert.ok(missionWorker.includes("runParallelSubAgents"), "mission worker must integrate parallel sub-agents");
assert.ok(missionWorker.includes("export const maxDuration = 55;"), "mission worker must keep maxDuration = 55");

// 5. UI status checks across Chat, Timeline, Deep Research, and Missions
for (const uiFile of [
  "components/InlineActivity.tsx",
  "components/AgentStatusLine.tsx",
  "components/AgentTimeline.tsx",
  "components/RealityDrawer.tsx",
  "components/MissionCenter.tsx",
]) {
  assert.ok(read(uiFile).includes("Sub-agent is running"), `${uiFile} must render English 'Sub-agent is running' status`);
}

console.log("Parallel Sub-Agents checks passed: activation, task splitting, English 'Sub-agent is running' UI, HMAC worker auth, Chat/Coder/Research/Mission integration.");
