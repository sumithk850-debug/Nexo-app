import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { TOOL_CATALOG } from "../lib/toolCatalog";
import {
  COMPACT_SKILL_SUMMARY,
  buildSkillContextFromMarkdown,
  extractActiveRunbooks,
  formatLiveCapabilitySnapshot,
  isCapabilityOrSkillQuery,
  matchRunbookKeys,
  shouldIncludeLiveCapabilityStatus,
} from "../lib/skillManifest";

const skillPath = path.join(process.cwd(), "SKILL.md");
assert.ok(fs.existsSync(skillPath), "SKILL.md must exist at repository root");

const markdown = fs.readFileSync(skillPath, "utf8");
assert.ok(markdown.length > 6_000, "SKILL.md must be comprehensive");

// 1. Every catalogued native tool must be documented in SKILL.md.
for (const toolName of Object.keys(TOOL_CATALOG)) {
  assert.ok(
    markdown.includes(toolName),
    `SKILL.md is missing documentation for catalogued tool: ${toolName}`,
  );
}

// 2. Confidentiality & secret hygiene checks.
for (const forbidden of [
  /hydrogen/i,
  /gemini-4/i,
  /gemini-3\.8/i,
  /gemini-3\.1/i,
  /gpt-oss/i,
  /\bopenrouter\b/i,
  /\bgroq\b/i,
  /\bcerebras\b/i,
  /particle-1/i,
  /ghp_[A-Za-z0-9]{10,}/,
  /vcp_[A-Za-z0-9]{10,}/,
]) {
  assert.ok(!forbidden.test(markdown), `SKILL.md must not leak ${forbidden}`);
  assert.ok(!forbidden.test(COMPACT_SKILL_SUMMARY), `COMPACT_SKILL_SUMMARY must not leak ${forbidden}`);
}

// 3. Required sections including all 7 Active Operating Runbooks.
for (const heading of [
  "User-Provided Tokens",
  "Hard Boundaries",
  "Maintenance Rule",
  "Environment Access",
  "Parallel Multi-Agent",
  "Durable Background Missions",
  "Browser Automation",
  "Live Voice Mode",
  "Active Operating Runbooks",
  "### Runbook A —",
  "### Runbook B —",
  "### Runbook C —",
  "### Runbook D —",
  "### Runbook E —",
  "### Runbook F —",
  "### Runbook G —",
]) {
  assert.ok(markdown.includes(heading), `SKILL.md must include: ${heading}`);
}

// 4. Full SKILL.md vs targeted Active Runbooks vs compact summary.
assert.equal(isCapabilityOrSkillQuery("What can you do?"), true);
assert.equal(isCapabilityOrSkillQuery("Can you read my SKILL.md?"), true);
assert.equal(isCapabilityOrSkillQuery("ඔයාට මොනවද කරන්න පුළුවන්?"), true);
assert.equal(isCapabilityOrSkillQuery("What is the capital of France?"), false);
assert.equal(isCapabilityOrSkillQuery("Good morning"), false);

const casual = buildSkillContextFromMarkdown("What is 2 + 2?", markdown);
assert.ok(casual.includes("KYVORIX AI CAPABILITIES SUMMARY"));
assert.ok(!casual.includes("ACTIVE OPERATING RUNBOOK"));
assert.ok(casual.length < 3_000, "Ordinary turns must stay compact");

const vercelTask = buildSkillContextFromMarkdown("Debug my Vercel 500 timeout error", markdown);
assert.ok(vercelTask.includes("ACTIVE OPERATING RUNBOOK"));
assert.ok(vercelTask.includes("Runbook A — Debugging Production / Vercel Deployment Failures"));
assert.ok(!vercelTask.includes("Runbook G — Artifacts"));
assert.ok(vercelTask.length < 6_000, "Targeted runbook turns must stay concise");

const full = buildSkillContextFromMarkdown("What can you do in KYVORIX?", markdown);
assert.ok(full.includes("KYVORIX SKILL MANIFEST"));
assert.ok(full.includes("Runbook F — User-Provided Token Handling"));
assert.ok(full.includes("github_read_files"));

// 5. Runbook matching (English + Sinhala + token pattern).
assert.deepEqual(matchRunbookKeys("Check the Supabase migration schema cache error"), ["C"]);
assert.deepEqual(matchRunbookKeys("Use ghp_1234567890abcdef to check Vercel logs"), ["F", "A"]);
assert.deepEqual(matchRunbookKeys("රිපෝ එකේ ෆයිල් කියවලා diff එක දෙන්න"), ["B"]);
assert.deepEqual(matchRunbookKeys("එක්සෙල් රිපෝට් එකක් හදන්න"), ["G"]);
assert.ok(extractActiveRunbooks(markdown, "Run npm run test and check screenshot").includes("Runbook D —"));

// 6. Live capability status trigger detection & formatting.
assert.equal(shouldIncludeLiveCapabilityStatus("What is 2 + 2?"), false);
assert.equal(shouldIncludeLiveCapabilityStatus("Good morning"), false);
assert.equal(shouldIncludeLiveCapabilityStatus("Check my Vercel deployment"), true);
assert.equal(shouldIncludeLiveCapabilityStatus("ඔයාට ගිට්හබ් එක බලන්න පුළුවන්ද?"), true);
assert.equal(shouldIncludeLiveCapabilityStatus("Is Environment Access turned on?"), true);

const guestSnapshot = formatLiveCapabilitySnapshot({
  signedIn: false,
  environmentAccess: false,
  github: { connected: false, hasAppInstallation: false, selectedRepo: null, state: "disconnected" },
  vercel: { state: "disconnected", username: null },
  supabase: { state: "disconnected", username: null },
  wikipedia: { enabled: false },
  craftV5: { state: "not_started" },
  browserAutomation: { connected: false, deviceLabel: null },
});
assert.ok(guestSnapshot.includes("Guest (not signed in)"));
assert.ok(guestSnapshot.includes("Requires sign-in"));

const partialSnapshot = formatLiveCapabilitySnapshot({
  signedIn: true,
  environmentAccess: false,
  github: { connected: true, hasAppInstallation: true, selectedRepo: "sumithk850-debug/Nexo-app", state: "connected" },
  vercel: { state: "expired", username: "hasith" },
  supabase: { state: "disconnected", username: null },
  wikipedia: { enabled: true },
  craftV5: { state: "active" },
  browserAutomation: { connected: true, deviceLabel: "Chrome" },
});
assert.ok(partialSnapshot.includes("selected repo: sumithk850-debug/Nexo-app"));
assert.ok(partialSnapshot.includes("expired (reconnect in Settings -> Integrations)"));
assert.ok(partialSnapshot.includes("OFF (turn ON in Settings -> Environment Access)"));
assert.ok(partialSnapshot.includes("trial active"));
assert.ok(partialSnapshot.includes("paired (Chrome)"));
assert.ok(partialSnapshot.includes("Setup still needed"));

const readySnapshot = formatLiveCapabilitySnapshot({
  signedIn: true,
  environmentAccess: true,
  github: { connected: true, hasAppInstallation: true, selectedRepo: "org/repo", state: "connected" },
  vercel: { state: "connected", username: "dev" },
  supabase: { state: "connected", username: "dev" },
  wikipedia: { enabled: true },
  craftV5: { state: "active" },
  browserAutomation: { connected: true, deviceLabel: "Edge" },
});
assert.ok(readySnapshot.includes("All core integrations and Environment Access are ready."));

console.log(`SKILL.md manifest + Active Runbooks + Live Status checks passed (${Object.keys(TOOL_CATALOG).length} tools, 7 runbooks, ${markdown.length} chars).`);
