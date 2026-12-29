import assert from "node:assert/strict";
import {
  FREE_MODE_CREDIT_MULTIPLIERS,
  TURN_RESERVATION_TOKENS,
  boundedTurnReservation,
  maxRawTokensForFreeBudget,
  scaleFreeModeTokens,
} from "../lib/intelligenceQuota";
import { readFileSync } from "node:fs";

// Bounded per-turn reservations never lock the full 500k pool
assert.equal(boundedTurnReservation("low", 500_000), TURN_RESERVATION_TOKENS.low);
assert.equal(boundedTurnReservation("medium", 500_000), TURN_RESERVATION_TOKENS.medium);
assert.equal(boundedTurnReservation("light", 500_000), TURN_RESERVATION_TOKENS.light);
assert.equal(boundedTurnReservation("max", 100_000), TURN_RESERVATION_TOKENS.max);
assert.equal(boundedTurnReservation("coder", 500_000), TURN_RESERVATION_TOKENS.coder);

// Clamps down cleanly when remaining budget is smaller than the cap
assert.equal(boundedTurnReservation("light", 2_500), 2_500);
assert.equal(boundedTurnReservation("low", 0), 0);
assert.equal(boundedTurnReservation("medium", -10), 0);
assert.equal(boundedTurnReservation("light", Number.NaN), 0);

// Light mode multiplier math
assert.equal(FREE_MODE_CREDIT_MULTIPLIERS.light, 1.5);
assert.equal(scaleFreeModeTokens(1000, "low"), 1000);
assert.equal(scaleFreeModeTokens(1000, "medium"), 1000);
assert.equal(scaleFreeModeTokens(1000, "light"), 1500);
assert.equal(maxRawTokensForFreeBudget(1500, "light"), 1000);
assert.equal(maxRawTokensForFreeBudget(0, "light"), 0);

// Mandatory DB migration contains light_tokens and all 7 updated functions
const sql = readFileSync(
  new URL("../supabase/migrations/20261229000000_add_light_tokens_quota.sql", import.meta.url),
  "utf8"
);
for (const token of [
  "add column if not exists light_tokens",
  "add column if not exists reserved_light_tokens",
  "check (mode in ('low','medium','light','max','coder'))",
  "kyvorix_sync_free_quota_reservation",
  "kyvorix_reserve_free_ai_tokens",
  "kyvorix_claim_guest_free_ai_quota",
  "kyvorix_claim_guest_ai_usage",
  "kyvorix_refresh_free_ai_quota",
  "kyvorix_expire_ai_token_reservations",
  "kyvorix_finalize_ai_tokens",
]) {
  assert.ok(sql.includes(token), `Missing required migration piece: ${token}`);
}

// Verify UI does not add reserved into used in useQuotaStatus.ts
const hook = readFileSync(new URL("../lib/useQuotaStatus.ts", import.meta.url), "utf8");
assert.ok(hook.includes("remaining: Math.max(0, usage.limit - usage.used)"), "Free remaining must not subtract reserved");
assert.ok(!hook.includes("usage.used + usage.reserved"), "useQuotaStatus must not add reserved to used");

console.log("PASS: verify-credit-reservation");
