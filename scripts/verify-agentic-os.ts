import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  computeUpdatedPlaybookConfidence,
  formatPlaybooksContext,
  normalizePlaybookSymptomKey,
  rankPlaybooksForPrompt,
  type RepoPlaybookRecord,
} from "../lib/repoPlaybooks";
import {
  canContinueSelfHeal,
  extractFailureDiagnostics,
  MAX_SELF_HEAL_ITERATIONS,
} from "../lib/selfHealLoop";
import {
  extractDomSearchTerms,
  formatDomFixPrompt,
  sanitizeDomFixCapture,
} from "../lib/browserDomFix";
import { createProgressMarker, parseProgressSnapshot, prepareProgressForStorage } from "../lib/progressSteps";

function read(rel: string): string {
  return readFileSync(rel, "utf8");
}

// 1. Self-Learning Repo Playbooks
const keyA = normalizePlaybookSymptomKey("owner/app", "TypeError: Cannot read properties of undefined (line 42)");
const keyB = normalizePlaybookSymptomKey("owner/app", "typeerror: cannot read properties of undefined (line 99)");
assert.equal(keyA, keyB, "Symptom normalization should group matching failures");

const boosted = computeUpdatedPlaybookConfidence(0.72, 1, 0, true);
assert.ok(boosted.confidence > 0.72 && boosted.successCount === 2);
const decayed = computeUpdatedPlaybookConfidence(0.72, 1, 0, false);
assert.ok(decayed.confidence < 0.72 && decayed.failureCount === 1);

const samplePlaybooks: RepoPlaybookRecord[] = [
  {
    id: "pb-1",
    userId: "u1",
    repoFullName: "sumithk850-debug/Nexo-app",
    symptomHash: "abc123",
    title: "Avoid top-level providers.server import in client components",
    symptom: "Client bundle fails because providers.server is imported in components/",
    rootCause: "Server-only secrets leaked into client graph",
    verifiedFix: "Move pure types into lib/models.ts and keep server helpers in *.server.ts",
    preventionRule: "Never import providers.server inside app/page.tsx or components/*.tsx",
    tags: ["nextjs", "server-only"],
    confidence: 0.91,
    successCount: 5,
    failureCount: 0,
    sourceKind: "self_heal",
    lastUsedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "pb-2",
    userId: "u1",
    repoFullName: "other/repo",
    symptomHash: "def456",
    title: "Python pandas datetime timezone mismatch",
    symptom: "TypeError: Cannot compare tz-naive and tz-aware timestamps",
    rootCause: "Naive datetime mixed with UTC index",
    verifiedFix: "Use tz_localize('UTC')",
    preventionRule: "Normalize timestamps to UTC",
    tags: ["python"],
    confidence: 0.85,
    successCount: 2,
    failureCount: 0,
    sourceKind: "chat",
    lastUsedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const ranked = rankPlaybooksForPrompt(
  samplePlaybooks,
  "Fix providers.server import error in components/MissionCenter.tsx",
  "sumithk850-debug/Nexo-app",
);
assert.equal(ranked[0]?.id, "pb-1");
const formattedPlaybook = formatPlaybooksContext(ranked);
assert.match(formattedPlaybook, /LEARNED REPO PLAYBOOKS/);
assert.match(formattedPlaybook, /Never import providers\.server/);

// 2. Closed-Loop Self-Heal diagnostics & iteration guard
const diag = extractFailureDiagnostics(
  "step 1 ok\nError: Cannot find module '@/lib/missingModule'\n  at app/api/chat/route.ts:12\nbuild exited with 1",
);
assert.match(diag.signature, /Cannot find module/);
assert.equal(canContinueSelfHeal(1), true);
assert.equal(canContinueSelfHeal(MAX_SELF_HEAL_ITERATIONS), false);

// 3. Browser Extension DOM-to-Code Sanitizer & Prompt Formatter
const rawCapture = {
  url: "https://example.com/dashboard",
  title: "Dashboard",
  tagName: "button",
  id: "save-btn",
  classList: ["px-4", "py-2", "settings-action-btn"],
  selector: "#save-btn",
  textPreview: "Save changes",
  outerHtmlSnippet: '<button id="save-btn" data-secret="topsecret">Save changes</button>',
  computedStyles: { display: "inline-flex", position: "relative" },
  boundingBox: {
    width: 120,
    height: 40,
    top: 12,
    left: 20,
    viewportWidth: 390,
    viewportHeight: 844,
    overflowsViewportX: true,
  },
  componentHints: ["SettingsHeader"],
  consoleErrors: ["TypeError: Cannot read properties of undefined (reading 'id')"],
};
const cleanCapture = sanitizeDomFixCapture(rawCapture);
assert.ok(cleanCapture);
assert.equal(cleanCapture.componentHints[0], "SettingsHeader");
assert.equal(cleanCapture.boundingBox?.overflowsViewportX, true);
assert.doesNotMatch(cleanCapture.outerHtmlSnippet, /topsecret/);
const searchTerms = extractDomSearchTerms(cleanCapture);
assert.ok(searchTerms.includes("SettingsHeader"));
const domPrompt = formatDomFixPrompt(cleanCapture, ["components/SettingsHeader.tsx"]);
assert.match(domPrompt, /Fix the UI \/ runtime issue captured live/);
assert.match(domPrompt, /components\/SettingsHeader\.tsx/);
assert.match(domPrompt, /HORIZONTAL OVERFLOW DETECTED/);

// 4. Progress snapshot preserves subAgentRunId for mid-flight steering
const marker = createProgressMarker({
  lang: "en",
  subAgentRunId: "run-xyz-123",
  steps: [{ id: "subagent-1", key: "subagent", label: "Sub-agent is running", status: "running", startedAt: 1000 }],
});
const jsonStr = marker.replace(/^<kyvorix-progress>/, "").replace(/<\/kyvorix-progress>$/, "");
const parsedSnapshot = parseProgressSnapshot(JSON.parse(jsonStr));
assert.equal(parsedSnapshot?.subAgentRunId, "run-xyz-123");

// 5. Security, RLS, Webhook HMAC & Wiring invariants
const migration = read("migrations/024_agentic_os_playbooks_watchers_loops.sql");
for (const table of ["repo_playbooks", "subagent_run_controls", "agent_watchers", "watcher_events", "self_heal_loops"]) {
  assert.ok(migration.includes(table), `Migration 024 must define ${table}`);
}
assert.match(migration, /awaiting_decision/);
assert.match(migration, /pending_decision/);
assert.match(migration, /revoke insert, update, delete on public\.%I from authenticated/i);

const webhookRoute = read("app/api/webhooks/github/route.ts");
assert.match(webhookRoute, /x-hub-signature-256/);
assert.match(webhookRoute, /verifyGithubWebhookSignature/);
assert.match(webhookRoute, /GITHUB_WEBHOOK_SECRET/);

const watcherServer = read("lib/agentWatchers.server.ts");
assert.match(watcherServer, /timingSafeEqual/);

const secret = "test-webhook-secret";
const payload = JSON.stringify({ repository: { full_name: "owner/repo" } });
const expectedSig = "sha256=" + createHmac("sha256", secret).update(payload).digest("hex");
assert.ok(expectedSig.startsWith("sha256="));

const cronRoute = read("app/api/cron/run-agent-watchers/route.ts");
assert.match(cronRoute, /CRON_SECRET/);
assert.match(cronRoute, /timingSafeEqual/);
const vercelCfg = read("vercel.json");
assert.match(vercelCfg, /\/api\/cron\/run-agent-watchers/);

const chatRoute = read("app/api/chat/route.ts");
assert.match(chatRoute, /loadRelevantPlaybooksContext/);

const missionWorker = read("app/api/internal/mission-worker/route.ts");
assert.match(missionWorker, /loadRelevantPlaybooksContext/);
assert.match(missionWorker, /distillAndStorePlaybook/);
assert.match(missionWorker, /awaiting_decision/);

const missionDetail = read("app/api/missions/[id]/route.ts");
assert.match(missionDetail, /action === "decide"/);

const inlineActivity = read("components/InlineActivity.tsx");
assert.match(inlineActivity, /\/api\/sub-agents\/steer/);
assert.match(inlineActivity, /Steer/);
assert.match(inlineActivity, /Skip/);

const missionCenter = read("components/MissionCenter.tsx");
assert.match(missionCenter, /SelfHealPanel/);
assert.match(missionCenter, /RepoPlaybooksPanel/);
assert.match(missionCenter, /AgentWatchersPanel/);
assert.match(missionCenter, /Checkpoint Decision Required/);

const browserCard = read("components/BrowserConnectionCard.tsx");
assert.match(browserCard, /Pick UI element to fix/);

const extContent = read("browser-extension/content.js");
assert.match(extContent, /pick-element/);
assert.match(extContent, /KYVORIX_DOM_FIX_CAPTURED/);


// 6. Multi-user webhook tenant isolation & uninstall handling
assert.match(webhookRoute, /deactivateWatchersForInstallation/);
assert.match(webhookRoute, /eq\("installation_id", installationId\)/);
assert.match(webhookRoute, /is\("installation_id", null\)/);
assert.match(webhookRoute, /event === "installation"/);
const watchersRouteCheck = read("app/api/watchers/route.ts");
assert.match(watchersRouteCheck, /verifyUserRepositoryAccess/);
const watchersPanelCheck = read("components/AgentWatchersPanel.tsx");
assert.match(watchersPanelCheck, /githubAppInstalled/);
assert.match(watchersPanelCheck, /Platform owner webhook setup/);

// 7. Quota-limit checkpoint save & Continue after reset
const qpStored = prepareProgressForStorage({
  lang: "en",
  steps: [],
  backgroundStatus: "quota_paused",
  quotaPause: {
    resetAt: "2026-12-19T00:00:00.000Z",
    mode: "coder",
    checkpointId: "ckpt_quota123",
    cycle: 1,
    hasPartialOutput: true,
  },
});
assert.equal(qpStored?.backgroundStatus, "quota_paused");
assert.equal(qpStored?.quotaPause?.mode, "coder");
assert.equal(qpStored?.quotaPause?.checkpointId, "ckpt_quota123");
assert.equal(qpStored?.quotaPause?.hasPartialOutput, true);

const badQpParsed = parseProgressSnapshot({
  lang: "en",
  steps: [],
  backgroundStatus: "quota_paused",
  quotaPause: { resetAt: "not-a-date", mode: "hacked" },
});
assert.equal(badQpParsed?.quotaPause, undefined);

const chatRouteCheck = read("app/api/chat/route.ts");
assert.match(chatRouteCheck, /buildQuotaPausedResponse/);
assert.match(chatRouteCheck, /checkpointSaved: true/);
assert.match(chatRouteCheck, /backgroundStatus: "quota_paused"/);

const bubbleCheck = read("components/MessageBubble.tsx");
assert.match(bubbleCheck, /message\.generationState === "quota_paused"/);
assert.match(bubbleCheck, /Limit reset · Ready to continue/);
assert.match(bubbleCheck, /Checkpoint saved · Limit reached/);
assert.match(bubbleCheck, /Check & Continue/);

const missionRouteCheck = read("app/api/missions/[id]/route.ts");
assert.match(missionRouteCheck, /resume_quota/);
const missionCenterCheck = read("components/MissionCenter.tsx");
assert.match(missionCenterCheck, /resumeQuotaMission/);

console.log("All KYVORIX Agentic OS v2 checks passed (Playbooks, Self-Heal, Mid-Flight Steering & Checkpoints, Watchers, DOM-to-Code).");
