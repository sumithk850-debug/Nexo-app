import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CHECKPOINT_RESERVE_MS,
  CHECKPOINT_RESUME_COOLDOWN_MS,
  CHECKPOINT_SOFT_DEADLINE_MS,
  MAX_CHECKPOINT_RESUME_CYCLES,
  VERCEL_MAX_DURATION_SECONDS,
  canResumeCheckpointCycle,
  computeProgressHash,
  consumeCheckpointResumeMarkers,
  consumeStreamingCheckpointResumeMarkers,
  createCheckpointResumeMarker,
  isCheckpointBudgetExceeded,
  remainingBeforeSoftDeadline,
} from "../lib/checkpointSupervisor";
import { MAX_AUTOMATIC_RESPONSE_CONTINUATIONS } from "../lib/responseContinuation";

assert.equal(VERCEL_MAX_DURATION_SECONDS, 300);
assert.equal(CHECKPOINT_SOFT_DEADLINE_MS, 285_000);
assert.equal(CHECKPOINT_SOFT_DEADLINE_MS + CHECKPOINT_RESERVE_MS, 300_000);
assert.equal(MAX_CHECKPOINT_RESUME_CYCLES, 10);
assert.equal(MAX_AUTOMATIC_RESPONSE_CONTINUATIONS, 10);
assert.ok(CHECKPOINT_RESUME_COOLDOWN_MS >= 1_000 && CHECKPOINT_RESUME_COOLDOWN_MS <= 5_000);

const start = 1_000_000;
assert.equal(isCheckpointBudgetExceeded(start, CHECKPOINT_SOFT_DEADLINE_MS, start + 284_999), false);
assert.equal(isCheckpointBudgetExceeded(start, CHECKPOINT_SOFT_DEADLINE_MS, start + 285_000), true);
assert.equal(remainingBeforeSoftDeadline(start, CHECKPOINT_SOFT_DEADLINE_MS, start + 280_000), 5_000);
assert.equal(remainingBeforeSoftDeadline(start, CHECKPOINT_SOFT_DEADLINE_MS, start + 290_000), 0);

const h1 = computeProgressHash("step 1 done", "tail alpha", ["step 2"]);
const h2 = computeProgressHash("step 1 and 2 done", "tail beta", ["step 3"]);
assert.notEqual(h1, h2);
assert.equal(canResumeCheckpointCycle(1, undefined, h1), true);
assert.equal(canResumeCheckpointCycle(9, h1, h2), true);
assert.equal(canResumeCheckpointCycle(10, h1, h2), false, "Cycle 10 must stop at the 10-cycle cap");
assert.equal(canResumeCheckpointCycle(3, h1, h1), false, "Zero-progress identical hashes must trip stall guard");

const marker = createCheckpointResumeMarker({
  checkpointId: "ckpt_abc123456789",
  cycle: 2,
  progressHash: h2,
  fallbackToken: "tok_signed_fallback",
});

// Split marker mid-stream across two chunks to verify zero raw marker leakage.
const splitAt = Math.floor(marker.length / 2);
const chunk1 = "Visible part 1. " + marker.slice(0, splitAt);
const chunk2 = marker.slice(splitAt) + " Visible part 2.";

const p1 = consumeStreamingCheckpointResumeMarkers(chunk1);
assert.equal(p1.content, "Visible part 1. ");
assert.equal(p1.resume, null);
assert.ok(p1.pending.startsWith("[KYVORIX:CHECKPOINT_RESUME:"));

const p2 = consumeStreamingCheckpointResumeMarkers(p1.pending + chunk2);
assert.equal(p2.content, " Visible part 2.");
assert.equal(p2.pending, "");
assert.equal(p2.resume?.checkpointId, "ckpt_abc123456789");
assert.equal(p2.resume?.cycle, 2);
assert.equal(p2.resume?.fallbackToken, "tok_signed_fallback");

const fullConsumed = consumeCheckpointResumeMarkers("Start." + marker + "End.");
assert.equal(fullConsumed.content, "Start.End.");
assert.equal(fullConsumed.resume?.checkpointId, "ckpt_abc123456789");

const chatRoute = readFileSync("app/api/chat/route.ts", "utf8");
assert.match(chatRoute, /CHECKPOINT_SOFT_DEADLINE_MS/);
assert.match(chatRoute, /saveExecutionCheckpoint/);
assert.match(chatRoute, /loadExecutionCheckpoint/);
assert.match(chatRoute, /createCheckpointResumeMarker/);

const nativeTools = readFileSync("lib/nativeTools.server.ts", "utf8");
assert.match(nativeTools, /softDeadlineAt/);
assert.match(nativeTools, /timedOutNearBudget/);

const page = readFileSync("app/page.tsx", "utf8");
assert.match(page, /consumeStreamingCheckpointResumeMarkers/);
assert.match(page, /CHECKPOINT_RESUME_COOLDOWN_MS/);
assert.match(page, /MAX_CHECKPOINT_RESUME_CYCLES/);

const missionWorker = readFileSync("app/api/internal/mission-worker/route.ts", "utf8");
assert.match(missionWorker, /saveExecutionCheckpoint/);
assert.match(missionWorker, /shouldAutoChain/);

const store = readFileSync("lib/checkpointStore.server.ts", "utf8");
assert.match(store, /kyvorix\/checkpoints/);
assert.match(store, /\.kyvorix-memory\/checkpoints/);
assert.match(store, /redactSecrets/);

 // Quota-resume routing and durable fallback checkpoint regression guards.
 assert.match(page, /override\?: \{ modelId: NexoModelId; isCoder: boolean; coderModel\?: string \}/);
 assert.match(page, /const targetModel = targetIsCoder \? "craft-v3"/);
 assert.match(page, /coderModel: targetCoderModel/);
 assert.match(page, /modelId: persistedModelId(?: as NexoModelId)?, content: pausedMessage, generationState: "quota_paused"/, "In-place Coder quota pause must keep the selected sub-model in local state.");
 assert.match(store, /persistFallbackCheckpointToken/);
 assert.match(store, /loadPersistedFallbackCheckpointToken/);
 assert.match(store, /deletePersistedFallbackCheckpointToken/);
 assert.match(store, /\.from\("kyvorix_checkpoint_fallbacks"\)[\s\S]*?\.delete\(\)/);
 assert.match(store, /If cleanup is temporarily unavailable,[\s\S]*?refreshedToken/);
 assert.match(store, /kyvorix_checkpoint_fallbacks/);
 const fallbackMigration = readFileSync("supabase/migrations/20261219062659_durable_checkpoint_fallbacks.sql", "utf8");
 assert.match(fallbackMigration, /enable row level security/i);
 assert.match(fallbackMigration, /to service_role/i);
 const cleanupMigration = readFileSync("supabase/migrations/20261219063517_cleanup_expired_checkpoint_fallbacks.sql", "utf8");
 assert.match(cleanupMigration, /cron\.schedule/i);
 assert.match(cleanupMigration, /kyvorix-cleanup-expired-checkpoint-fallbacks/);
 assert.match(cleanupMigration, /delete from public\.kyvorix_checkpoint_fallbacks/i);
 assert.match(cleanupMigration, /expires_at <= now\(\)/i);

console.log("Checkpoint & 10-cycle auto-resume verification checks passed.");
