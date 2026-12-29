import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { normalizeProviderUsage, requireProviderUsage } from "../lib/tokenAccounting";
import { CODER_DAILY_TOKEN_LIMIT, FREE_DAILY_TOKEN_LIMIT, TOKENS_PER_CREDIT, tokensToCredits } from "../lib/intelligenceQuota";

const groq = normalizeProviderUsage({ usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 } }, "groq");
assert.deepEqual(groq, { promptTokens: 120, completionTokens: 30, totalTokens: 150, source: "provider" });
const openrouter = normalizeProviderUsage({ usage: { input_tokens: 80, output_tokens: 20, total_tokens: 100 } }, "openrouter");
assert.equal(openrouter?.totalTokens, 100);
const gemini = normalizeProviderUsage({ usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 40, thoughtsTokenCount: 10, totalTokenCount: 250 } }, "gemini");
assert.deepEqual(gemini, { promptTokens: 200, completionTokens: 50, totalTokens: 250, source: "provider" });
assert.equal(normalizeProviderUsage({ usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10 } }, "gemini"), null);
const toolOnly = { choices: [{ message: { content: null, tool_calls: [{ function: { name: "lookup", arguments: JSON.stringify({ q: "hello" }) } }] } }] };
assert.equal(normalizeProviderUsage(toolOnly, "groq"), null);
assert.throws(() => requireProviderUsage(toolOnly, "groq"), /usage metadata missing/i);
const geminiToolOnly = { candidates: [{ content: { parts: [{ functionCall: { name: "lookup", args: { query: "hello" } } }] } }] };
assert.equal(normalizeProviderUsage(geminiToolOnly, "gemini"), null);
assert.throws(() => requireProviderUsage(geminiToolOnly, "gemini"), /usage metadata missing/i);
assert.equal(requireProviderUsage({ usage: { total_tokens: 12 } }, "groq").totalTokens, 12);

const migration = readFileSync("supabase/migrations/20261213061349_harden_provider_usage_reservations.sql", "utf8");
assert.match(migration, /expires_at/);
assert.match(migration, /kyvorix_expire_ai_token_reservations/);
assert.match(migration, /kyvorix_claim_guest_ai_usage/);
assert.match(migration, /kyvorix_stage_ai_token_usage/);
assert.match(migration, /status<>'reserved'/i);
assert.match(migration, /overage_tokens/);
assert.match(migration, /for update skip locked/i);
assert.match(migration, /pg_advisory_xact_lock\(hashtextextended\(p_owner_key \|\| ':' \|\| v_date::text, 0\)\)/);
assert.match(migration, /if p_guest_owner_key < v_user_owner_key then[\s\S]*?pg_advisory_xact_lock[\s\S]*?else[\s\S]*?pg_advisory_xact_lock/i);
const expiryFunction = migration.slice(migration.indexOf("create or replace function public.kyvorix_expire_ai_token_reservations"), migration.indexOf("create or replace function public.kyvorix_reserve_ai_tokens"));
assert.ok(expiryFunction.indexOf("pg_advisory_xact_lock") < expiryFunction.indexOf("for update skip locked"), "Expiry must acquire owner/day lock before reservation row locks.");
const finalizeFunction = migration.slice(migration.indexOf("create or replace function public.kyvorix_finalize_ai_tokens"));
assert.ok(finalizeFunction.indexOf("pg_advisory_xact_lock") < finalizeFunction.indexOf("for update"), "Finalization must acquire owner/day lock before reservation row locks.");

assert.match(migration, /p_actual_tokens-v_reservation\.reserved_tokens/);
const nativeTools = readFileSync("lib/nativeTools.server.ts", "utf8");
assert.match(nativeTools, /maxOutputTokens: toolRoundOutputTokens\(input\)/);
assert.match(nativeTools, /max_completion_tokens: toolRoundOutputTokens\(input\)/);
assert.match(nativeTools, /max_tokens: toolRoundOutputTokens\(input\)/);
// Tool rounds get room for the call itself, but the request's usage budget still caps them.
assert.match(nativeTools, /Math\.min\(Math\.max\(input\.maxCompletionTokens \?\? 1200, 2048\), input\.maxUsageTokens \?\? 2048\)/);
const route = readFileSync("app/api/chat/route.ts", "utf8");
assert.match(route, /usageReservationManagedExternally: true/);
assert.match(route, /providerActualTokens \+ nativeToolActualTokens/);
assert.doesNotMatch(route, /fallbackActual/);
assert.match(route, /maxOutputTokens:\s*requestOutputTokenLimit/);
assert.match(route, /max_tokens:\s*requestOutputTokenLimit/);
assert.ok(route.indexOf("requestReservation") < route.indexOf("await runNativeToolLoop("), "One parent reservation must be created before native tool rounds.");
console.log("Provider token accounting and lifecycle source checks passed.");


// Free quota and shared Coder/Craft V5 accounting regression checks.
const quotaConfig = readFileSync("lib/intelligenceQuota.ts", "utf8");
assert.match(quotaConfig, /FREE_DAILY_TOKEN_LIMIT = 500_000/);
assert.match(quotaConfig, /CODER_DAILY_TOKEN_LIMIT = 120_000/);
assert.equal(TOKENS_PER_CREDIT, 1_000);
assert.equal(FREE_DAILY_TOKEN_LIMIT, 500_000);
assert.equal(CODER_DAILY_TOKEN_LIMIT, 120_000);
assert.equal(tokensToCredits(1), 0.001);
assert.equal(tokensToCredits(999), 0.999);
assert.equal(tokensToCredits(1_000), 1);
assert.equal(tokensToCredits(500_000), 500);
assert.equal(tokensToCredits(120_000), 120);
assert.equal(tokensToCredits(-10), 0);

const unifiedUsage = readFileSync("lib/unifiedUsage.server.ts", "utf8");
assert.match(unifiedUsage, /"low" \| "medium" \| "light" \| "max" \| "coder"/);
assert.match(unifiedUsage, /input\.mode === "coder" \? CODER_DAILY_TOKEN_LIMIT/);
assert.match(unifiedUsage, /coderRemaining:/);
assert.match(unifiedUsage, /\.select\("mode,reserved_tokens"\)/);
assert.match(unifiedUsage, /filter\(\(row\) => row\.mode === "coder"\)/);
assert.match(unifiedUsage, /coderReserved:|coderReserved =/);

const quotaRoute = readFileSync("app/api/chat/route.ts", "utf8");
assert.match(quotaRoute, /const quotaMode: IntelligenceMode = isCoderMode \? "coder"/);
assert.match(quotaRoute, /mode: quotaMode/);
assert.match(quotaRoute, /requestTokenBudget - nativeToolActualTokens/);
assert.match(quotaRoute, /usageReservationManagedExternally: true/);
assert.match(quotaRoute, /providerActualTokens \+ nativeToolActualTokens/);
assert.doesNotMatch(quotaRoute, /checkCoderTokenAvailability|estimateTokens|recordTokenUsage|consumeCraftV5Tokens/);

const quotaMigration = readFileSync("supabase/migrations/20261219062540_unify_coder_and_craft_v5_token_quota.sql", "utf8");
assert.match(quotaMigration, /add column if not exists coder_tokens/);
assert.match(quotaMigration, /add column if not exists reserved_coder_tokens/);
assert.match(quotaMigration, /mode in \('low','medium','max','coder'\)/);
assert.match(quotaMigration, /reserved_coder_tokens=u\.reserved_coder_tokens/);
assert.match(quotaMigration, /coder_tokens=u\.coder_tokens/);
assert.match(quotaMigration, /p_mode='coder'/);
assert.match(quotaMigration, /v_reservation\.mode='coder'/);

const usagePanel = readFileSync("components/RateLimitationPanel.tsx", "utf8");
assert.match(usagePanel, /500 shared Credits/);
assert.doesNotMatch(usagePanel, /tokens/);
assert.match(usagePanel, /Coder \+ Craft V5/);
assert.match(usagePanel, /coderRemaining/);
assert.doesNotMatch(usagePanel, /1,000/);
const usageWarning = readFileSync("components/UsageWarningBanner.tsx", "utf8");
assert.match(usageWarning, /label: "Free"[\s\S]*label: "Coder"[\s\S]*label: "Max"/);
assert.match(usageWarning, /Credits allowance/);
assert.doesNotMatch(usageWarning, /tokens/i);

const craftTrialServer = readFileSync("lib/craftV5Trial.server.ts", "utf8");
assert.doesNotMatch(craftTrialServer, /CRAFT_V5_TOKEN_LIMIT|consumeCraftV5Tokens|getCraftV5TokenWindow/);
const craftTrialRoute = readFileSync("app/api/craft-v5/trial/route.ts", "utf8");
assert.match(craftTrialRoute, /usage\.coderRemaining/);
assert.match(craftTrialRoute, /creditsWindow/);
assert.doesNotMatch(craftTrialRoute, /tokenWindow|tokensUsed|remainingTokens/);
const chatPage = readFileSync("app/page.tsx", "utf8");
const usageApiRoute = readFileSync("app/api/usage/route.ts", "utf8");
assert.match(usageApiRoute, /freeDailyCredits/);
assert.match(usageApiRoute, /coderDailyCredits/);
assert.match(usageApiRoute, /tokensToCredits\(usage\.used\)/);
assert.doesNotMatch(usageApiRoute, /freeDailyTokens|coderDailyTokens|maxDailyTokens/);
assert.match(chatPage, /data\.creditsWindow/);
assert.doesNotMatch(chatPage, /data\.tokenWindow/);
// Coder quota exhaustion must display the server's current Credits allowance and reset time,
// never the retired token-count message or legacy pausedUntil field.
const coderLimitHandler = chatPage.slice(chatPage.indexOf('errData?.error === "coder_token_limit_reached"'), chatPage.indexOf("const limitMessage", chatPage.indexOf('errData?.error === "coder_token_limit_reached"')));
assert.match(coderLimitHandler, /errData\?\.message/);
assert.match(coderLimitHandler, /errData\?\.resetAt/);
assert.match(coderLimitHandler, /setCraftV5TokenWindow\(\{ remainingCredits, resetAt \}\)/);
assert.doesNotMatch(coderLimitHandler, /3,000|pausedUntil/);
const rollingQuotaMigration = readFileSync("supabase/migrations/20261219090000_add_free_five_hour_rolling_quota.sql", "utf8");
assert.match(rollingQuotaMigration, /kyvorix_free_ai_quota_state/);
assert.match(rollingQuotaMigration, /interval '5 hours'/i);
assert.match(rollingQuotaMigration, /reset_at <= now\(\)/);
assert.match(rollingQuotaMigration, /free_window_id/);
assert.match(rollingQuotaMigration, /after update of status/i);
assert.match(rollingQuotaMigration, /for update/);
assert.match(rollingQuotaMigration, /on conflict\(owner_key\) do nothing/i);
assert.match(rollingQuotaMigration, /kyvorix_claim_guest_free_ai_quota/);
assert.match(rollingQuotaMigration, /kyvorix_refresh_free_ai_quota/);
assert.match(rollingQuotaMigration, /free_window_id=q\.window_id/);
assert.match(rollingQuotaMigration, /now\(\) \+ interval '5 hours'/i);
assert.match(rollingQuotaMigration, /d\.usage_date=\(timezone\('utc',now\(\)\)\)::date/);
assert.match(rollingQuotaMigration, /p_mode not in \('low','medium'\)/);
assert.match(rollingQuotaMigration, /p_daily_limit/);
assert.match(rollingQuotaMigration, /create unique index if not exists kyvorix_free_ai_quota_window_id_idx/);
assert.match(rollingQuotaMigration, /for v_lock_date in[\s\S]*?pg_advisory_xact_lock[\s\S]*?select \* into v_guest/i);
assert.doesNotMatch(rollingQuotaMigration, /create or replace function public\.kyvorix_reserve_ai_tokens/);
assert.match(quotaRoute, /freeQuotaPending/);
assert.match(quotaRoute, /five-hour cooldown has started/);
assert.match(chatPage, /freeQuotaPending/);
assert.match(chatPage, /five-hour cooldown starts only if completed usage fully exhausts/);
const unifiedUsageSource = readFileSync("lib/unifiedUsage.server.ts", "utf8");
assert.match(unifiedUsageSource, /input\.mode === "low" \|\| input\.mode === "medium" \|\| input\.mode === "light"\s*\? "kyvorix_reserve_free_ai_tokens"/);
assert.match(unifiedUsageSource, /kyvorix_claim_guest_free_ai_quota/);
assert.match(unifiedUsageSource, /freeState\?\.reset_at/);
assert.match(unifiedUsageSource, /coderResetAt: dailyResetAt/);
assert.match(unifiedUsageSource, /maxResetAt: dailyResetAt/);
const quotaStatusSource = readFileSync("lib/useQuotaStatus.ts", "utf8");
assert.match(quotaStatusSource, /usage\.coderResetAt/);
assert.match(quotaStatusSource, /usage\.maxResetAt/);
assert.match(quotaStatusSource, /usage\.resetAt/);
assert.match(quotaStatusSource, /const activePoolKey = resolveActivePool/);
assert.match(quotaStatusSource, /resetAt: string \| null/);

