import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { TOOL_CATALOG } from "../lib/toolCatalog";
import {
  COMPACT_SKILL_SUMMARY,
  buildSkillContextFromMarkdown,
  extractRunbook,
  extractFullManifest,
  RUNBOOK_KEYS,
  CAPABILITY_GUIDE_SECTIONS,
  formatLiveCapabilitySnapshot,
} from "../lib/skillManifest";
import {
  MASTER_GUIDE_DOCS,
  DEFAULT_GUIDE_CHUNK_CHARS,
  formatMasterGuideIndex,
  getMasterGuideMeta,
  listMasterGuideHeadings,
  extractMasterGuideSection,
  sliceGuideChunk,
} from "../lib/masterGuide";
import { CAPABILITY_GUIDE_TOOL } from "../lib/nativeToolDefinitions";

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
  /helium/i,
  /gemini-4/i,
  /gemini-3\.8/i,
  /gemini-3\.1/i,
  /gpt-oss/i,
  /\bopenrouter\b/i,
  /\bgroq\b/i,
  /\bcerebras\b/i,
  /particle-1/i,
  /dl\.new/i,
  /dl_sk_/i,
  /deepseek/i,
  /openrelay/i,
  /v4\.1-flash/i,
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

// 4. No keyword routing: the compact summary is always injected; detail is read by the model through the tool.
const compact = buildSkillContextFromMarkdown();
assert.ok(compact.includes("KYVORIX AI CAPABILITIES SUMMARY"));
assert.ok(compact.includes("kyvorix_capability_guide"), "The compact summary must tell the model about the guide tool");
assert.ok(compact.length < 4_000, "The always-on context must stay compact");
assert.ok(extractFullManifest(markdown).includes("github_read_files"));
for (const key of RUNBOOK_KEYS) {
  assert.ok(extractRunbook(markdown, key).startsWith(`### Runbook ${key} —`), `Runbook ${key} must be extractable`);
}
assert.ok(!extractRunbook(markdown, "A").includes("Runbook B —"));
assert.ok(extractRunbook(markdown, "F").includes("Runbook F — User-Provided Token Handling"));
assert.equal(extractRunbook("", "A"), "");
assert.equal(CAPABILITY_GUIDE_SECTIONS.length, 11);
const sourceOf = (file: string) => fs.readFileSync(file, "utf8");
for (const file of ["lib/skillManifest.ts", "lib/skillManifest.server.ts", "lib/liveCapabilityStatus.server.ts", "lib/commandCapability.server.ts", "lib/capabilityGuide.server.ts", "lib/masterGuide.ts", "lib/masterGuide.server.ts"]) {
  assert.ok(!/QUERY_PATTERN|RUNBOOK_MATCHERS|matchRunbookKeys|isCapabilityOrSkillQuery|shouldIncludeLiveCapabilityStatus/.test(sourceOf(file)), `${file} must not contain keyword routing`);
}
const route = sourceOf("app/api/chat/route.ts");
assert.ok(route.includes("buildSkillPromptContext()") && !route.includes("buildLiveCapabilityContext") && !route.includes("classifyCommandIntent"), "The chat route injects no keyword-gated context");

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

// 5. Modular Master Documentation Library (22 chapters) + progressive loading & pagination.
assert.equal(MASTER_GUIDE_DOCS.length, 23, "Master Guide must define 23 chapters (index + 00..21)");
const masterIndex = formatMasterGuideIndex();
assert.ok(masterIndex.length < DEFAULT_GUIDE_CHUNK_CHARS, "master_index must fit cleanly inside one tool call chunk");
assert.equal(getMasterGuideMeta("../SKILL"), null, "Path traversal must be rejected");
assert.equal(getMasterGuideMeta("09-error-recovery")?.id, "09-error-recovery");

const masterForbidden = [
  /hydrogen/i,
  /helium/i,
  /gemini-4/i,
  /gemini-3\.8/i,
  /gemini-3\.1/i,
  /gpt-oss/i,
  /\bopenrouter\b/i,
  /\bgroq\b/i,
  /\bcerebras\b/i,
  /particle-1/i,
  /dl\.new/i,
  /dl_sk_/i,
  /deepseek/i,
  /openrelay/i,
  /v4\.1-flash/i,
  /ghp_[A-Za-z0-9]{10,}/,
  /vcp_[A-Za-z0-9]{10,}/,
];

let totalMasterChars = 0;
for (const doc of MASTER_GUIDE_DOCS) {
  const docPath = path.join(process.cwd(), "docs", "master-guide", doc.filename);
  assert.ok(fs.existsSync(docPath), `Missing Master Guide file: ${doc.filename}`);
  const text = fs.readFileSync(docPath, "utf8");
  assert.ok(text.trim().length > 400, `Master Guide file is too sparse: ${doc.filename}`);
  totalMasterChars += text.length;
  for (const forbidden of masterForbidden) {
    assert.ok(!forbidden.test(text), `docs/master-guide/${doc.filename} must not leak ${forbidden}`);
  }
  const headings = listMasterGuideHeadings(text);
  assert.ok(headings.length >= 2, `Master Guide doc must have heading anchors: ${doc.filename}`);
  const target = headings.find((h) => h.level >= 2) ?? headings[0];
  const section = extractMasterGuideSection(text, target.anchor);
  assert.ok(section.includes(target.heading), `Anchor extraction failed for ${doc.filename}#${target.anchor}`);
}

const toolsDoc = fs.readFileSync(path.join(process.cwd(), "docs", "master-guide", "04-tools.md"), "utf8");
for (const toolName of Object.keys(TOOL_CATALOG)) {
  assert.ok(toolsDoc.includes(toolName), `docs/master-guide/04-tools.md is missing tool: ${toolName}`);
}

// Multi-call pagination reconstructs text cleanly with zero dropped chars or broken chunks.
const sampleLong = Array.from({ length: 120 }, (_, i) => `Paragraph ${i + 1}: KYVORIX verified chunk check — සිංහල පරීක්ෂාව ✨.`).join("\n\n");
let offset = 0;
let stitched = "";
let calls = 0;
while (true) {
  const chunk = sliceGuideChunk(sampleLong, offset, 1_500);
  assert.ok(chunk.returned_chars > 0 && chunk.returned_chars <= 1_500, "Chunk must stay strictly within budget");
  stitched += chunk.text;
  calls += 1;
  if (!chunk.has_more) break;
  assert.ok(chunk.next_offset !== null && chunk.next_offset > offset, "Pagination must advance offset");
  offset = chunk.next_offset;
  assert.ok(calls < 50, "Pagination loop must terminate");
}
assert.ok(calls >= 3, "Long sample must span multiple chunks");
assert.equal(stitched, sampleLong.trim(), "Stitched chunks must exactly match original text");

// Tool schema & Vercel output file tracing checks.
const props = CAPABILITY_GUIDE_TOOL.parameters.properties;
for (const key of ["sections", "master_doc", "anchor", "headings_only", "offset", "max_chars"]) {
  assert.ok(key in props, `CAPABILITY_GUIDE_TOOL schema missing property: ${key}`);
}
assert.ok((props.sections.items?.enum ?? []).includes("master_index"), "Tool enum must include master_index");
const nextConfig = fs.readFileSync(path.join(process.cwd(), "next.config.mjs"), "utf8");
for (const routeKey of ['"/api/chat"', '"/api/native-tools"', '"/api/internal/sub-agent"']) {
  assert.ok(nextConfig.includes(routeKey) && nextConfig.includes("docs/master-guide/**/*.md"), `next.config.mjs must trace docs/master-guide for ${routeKey}`);
}

console.log(`SKILL.md + Master Guide checks passed (${Object.keys(TOOL_CATALOG).length} tools, 7 runbooks, ${MASTER_GUIDE_DOCS.length} master docs, ${totalMasterChars} chars, ${calls}-chunk pagination verified).`);
