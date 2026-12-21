import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { TOOL_CATALOG } from "../lib/toolCatalog";
import {
  COMPACT_SKILL_SUMMARY,
  buildSkillContextFromMarkdown,
  isCapabilityOrSkillQuery,
} from "../lib/skillManifest";

const skillPath = path.join(process.cwd(), "SKILL.md");
assert.ok(fs.existsSync(skillPath), "SKILL.md must exist at repository root");

const markdown = fs.readFileSync(skillPath, "utf8");
assert.ok(markdown.length > 4_000, "SKILL.md must be comprehensive");

// 1. Every catalogued native tool must be documented in SKILL.md so new tools
//    cannot silently ship without updating the manifest.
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
  assert.ok(
    !forbidden.test(markdown),
    `SKILL.md must not leak forbidden term or token matching ${forbidden}`,
  );
  assert.ok(
    !forbidden.test(COMPACT_SKILL_SUMMARY),
    `COMPACT_SKILL_SUMMARY must not leak forbidden term or token matching ${forbidden}`,
  );
}

// 3. Required sections including user-provided tokens & maintenance rule.
for (const heading of [
  "User-Provided Tokens",
  "Hard Boundaries",
  "Maintenance Rule",
  "Environment Access",
  "Parallel Multi-Agent",
  "Durable Background Missions",
  "Browser Automation",
  "Live Voice Mode",
]) {
  assert.ok(markdown.includes(heading), `SKILL.md must include section: ${heading}`);
}

// 4. Query classification (English + Sinhala + token detection).
assert.equal(isCapabilityOrSkillQuery("What can you do?"), true);
assert.equal(isCapabilityOrSkillQuery("Can you read my SKILL.md?"), true);
assert.equal(isCapabilityOrSkillQuery("ඔයාට මොනවද කරන්න පුළුවන්?"), true);
assert.equal(isCapabilityOrSkillQuery("github ටෝකන් එක දුන්නොත් වැඩ කරන්න පුළුවන්ද?"), true);
assert.equal(isCapabilityOrSkillQuery("Use token ghp_1234567890abcdef"), true);
assert.equal(isCapabilityOrSkillQuery("What is the capital of France?"), false);
assert.equal(isCapabilityOrSkillQuery("Good morning"), false);

// 5. Compact vs full prompt injection.
const compact = buildSkillContextFromMarkdown("What is 2 + 2?", markdown);
assert.ok(compact.includes("KYVORIX AI CAPABILITIES SUMMARY"));
assert.ok(compact.length < 3_000, "Ordinary turns must stay compact");

const full = buildSkillContextFromMarkdown("What can you do with GitHub and Vercel?", markdown);
assert.ok(full.includes("KYVORIX SKILL MANIFEST"));
assert.ok(full.includes("github_read_files"));
assert.ok(full.includes("User-Provided Tokens"));

console.log(`SKILL.md manifest checks passed (${Object.keys(TOOL_CATALOG).length} tools verified, ${markdown.length} chars).`);
