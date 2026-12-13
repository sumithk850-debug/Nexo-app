import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeStep, reviewStep, buildStepContext, parseAcceptance, dependenciesSatisfied, taskRows, outputSha256 } from "../lib/missionTaskGraph";
import { guestNetworkKey, getClientIp } from "../lib/guestNetworkLimit";
import { sanitizeAttributes, startSpan } from "../lib/agentTrace";
import { verifyMission } from "../lib/missionVerification";

// --- task graph ---
assert.equal(normalizeStep({ title: "", instruction: "x" }, 0), null);
const a = normalizeStep({ title: "Read repo", instruction: "Read the README", acceptance: "README summarised", dependsOn: [5, -1, 0, 0, "1", 1.5], evil: "drop" }, 2)!;
assert.deepEqual(a.dependsOn, [0], "dependencies may only point to earlier steps, once");
assert.equal(a.acceptance, "README summarised");
assert.ok(!("evil" in a));
assert.deepEqual(normalizeStep({ title: "t", instruction: "i", dependsOn: [0] }, 0)!.dependsOn, undefined, "the first step cannot depend on anything");
const review = reviewStep(3);
assert.deepEqual(review.dependsOn, [0, 1, 2]);
assert.equal(dependenciesSatisfied(review, 2), false);
assert.equal(dependenciesSatisfied(review, 3), true);

const plan = [a, review].map((step, index) => (index === 0 ? { ...step, dependsOn: undefined } : step));
const context = buildStepContext([{ title: "A", instruction: "i" }, { title: "B", instruction: "i" }, { title: "C", instruction: "i", dependsOn: [1] }], [
  { title: "A", output: "a".repeat(3000) }, { title: "B", output: "b".repeat(3000) },
], 2);
assert.ok(context.includes("Step 2: B (dependency)") && !context.includes("Step 1: A (dependency)"));
assert.ok(context.split("a".repeat(701)).length === 1 && context.includes("b".repeat(2800)), "non-dependencies are shortened, dependencies kept");
assert.equal(plan.length, 2);

assert.deepEqual(parseAcceptance("Deliverable text here that is long enough.\nACCEPTANCE: met - all points covered"), { verdict: "met", text: "Deliverable text here that is long enough." });
assert.equal(parseAcceptance("x\nACCEPTANCE: partially met, missing tests").verdict, "partial");
assert.equal(parseAcceptance("x\nACCEPTANCE: not met").verdict, "not_met");
assert.equal(parseAcceptance("no verdict line").verdict, "unreported");
assert.equal(taskRows({ missionId: "m", userId: "u", plan: [a] })[0].depends_on.length, 1);
assert.equal(outputSha256("x").length, 64);

// --- verification uses acceptance + tool evidence ---
const base = [{ title: "Step one", output: "A".repeat(120) }, { title: "Quality review", output: "B".repeat(120) }];
const passed = verifyMission(["Step one", "Quality review"], base, "C".repeat(200));
assert.equal(passed.status, "passed");
assert.equal(passed.evidenceLevel, "output-only");
assert.ok(passed.note.includes("not independent external evidence"));
const failedAcceptance = verifyMission(["Step one", "Quality review"], [{ ...base[0], acceptance: "not_met" }, base[1]], "C".repeat(200));
assert.equal(failedAcceptance.status, "attention");
const evidenced = verifyMission(["Step one", "Quality review"], [{ ...base[0], toolRuns: [{ name: "github_read_files", failed: false }] }, base[1]], "C".repeat(200));
assert.equal(evidenced.evidenceLevel, "tool-evidenced");
const claim = verifyMission(["Step one", "Quality review"], [{ title: "Step one", output: "I ran the tests and the build passed on the repository." }, base[1]], "C".repeat(200));
assert.equal(claim.status, "attention", "claiming a test run is never accepted");
const fetchedClaimWithoutTool = verifyMission(["Step one", "Quality review"], [{ title: "Step one", output: "I fetched the website pages and summarised them for you." }, base[1]], "C".repeat(200));
assert.equal(fetchedClaimWithoutTool.status, "attention");
const fetchedClaimWithTool = verifyMission(["Step one", "Quality review"], [{ title: "Step one", output: "I fetched the website pages and summarised them for you.", toolRuns: [{ name: "web_fetch_url", failed: false }] }, base[1]], "C".repeat(200));
assert.equal(fetchedClaimWithTool.status, "passed");
const mostlyFailed = verifyMission(["Step one", "Quality review"], [{ ...base[0], toolRuns: [{ name: "a", failed: true }, { name: "b", failed: true }, { name: "c", failed: false }] }, base[1]], "C".repeat(200));
assert.equal(mostlyFailed.status, "attention");

// --- guest network key ---
const day = "2026-12-13";
const k1 = guestNetworkKey("203.0.113.9", day, "secret")!;
assert.match(k1, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, "UUID-shaped so it fits a text or uuid column");
assert.equal(k1, guestNetworkKey("203.0.113.9", day, "secret"));
assert.notEqual(k1, guestNetworkKey("203.0.113.10", day, "secret"));
assert.notEqual(k1, guestNetworkKey("203.0.113.9", "2026-12-14", "secret"), "the key rotates daily");
assert.ok(!k1.includes("203"), "no raw IP in the key");
assert.equal(guestNetworkKey(null, day, "secret"), null);
assert.equal(guestNetworkKey("203.0.113.9", day, ""), null, "no secret -> no key (fails open to the session limit)");
const headers = (map: Record<string, string>) => ({ get: (name: string) => map[name] ?? null });
assert.equal(getClientIp(headers({ "x-forwarded-for": "198.51.100.7, 10.0.0.1" })), "198.51.100.7");
assert.equal(getClientIp(headers({ "x-forwarded-for": "<script>" })), null);
assert.equal(getClientIp(headers({})), null);

// --- trace safety ---
const clean = sanitizeAttributes({ mission: "m1", tool: "web_fetch_url", prompt: "secret prompt", token: "abc", model: "key sk-abcdefghijkl and Bearer abcdefghijklmnop", toolCalls: 2 });
assert.deepEqual(Object.keys(clean).sort(), ["mission", "model", "tool", "toolCalls"]);
assert.ok(!String(clean.model).includes("sk-abcdefghijkl") && !String(clean.model).includes("Bearer abc"));
const lines: string[] = [];
const span = startSpan("t", { mission: "m" }, undefined, (line) => lines.push(line));
span.end({ outcome: "ok" }); span.end({ outcome: "again" });
assert.equal(lines.length, 1, "a span ends once");
assert.equal(JSON.parse(lines[0]).outcome, "ok");

// --- wiring ---
const worker = readFileSync("app/api/internal/mission-worker/route.ts", "utf8");
for (const needle of ["normalizeStep", "reviewStep", "buildStepContext", "parseAcceptance", "taskRows", "saveCheckpoint", "updateTask", 'startSpan("mission.step"']) assert.ok(worker.includes(needle), `worker must use ${needle}`);
const migration = readFileSync("migrations/023_mission_task_graph.sql", "utf8");
for (const needle of ["mission_tasks", "mission_checkpoints", "primary key (mission_id, step_index)", "enable row level security"]) assert.ok(migration.includes(needle), `migration 023 must define ${needle}`);
assert.ok(!/grant (insert|update|delete)[^;]*to authenticated/i.test(migration));
const chat = readFileSync("app/api/chat/route.ts", "utf8");
assert.ok(chat.includes("guestNetworkSessionKey(req)") && chat.includes("GUEST_NETWORK_LIMIT_MULTIPLIER") && chat.includes('console.warn("[chat:guest-network-limit]"'), "chat route must apply the guest network limit and fail open safely");
const sdk = readFileSync("lib/agentSdk.server.ts", "utf8");
assert.ok(sdk.includes("shouldDeferTools") && sdk.includes("toolSearch") && sdk.includes('KYVORIX_SDK_TOOL_SEARCH === "1"'));
const ui = readFileSync("components/MissionCenter.tsx", "utf8");
assert.ok(ui.includes("MissionTimeline") && ui.includes("payload.events"));

console.log("Mission task graph checks passed: dependencies, acceptance, checkpoints, evidence rules, guest network key, safe tracing, wiring.");
