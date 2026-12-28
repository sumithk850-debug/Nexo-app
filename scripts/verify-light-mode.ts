import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NEXO_MODELS, getPublicModel } from "../lib/models";
import { getModelDisplayName } from "../lib/modelDisplay";
import {
  FREE_MODE_CREDIT_MULTIPLIERS,
  maxRawTokensForFreeBudget,
  scaleFreeModeTokens,
} from "../lib/intelligenceQuota";
import {
  INTELLIGENCE_MODE_PROVIDER_CONFIG,
  LIGHT_PRIMARY_MODEL,
  LIGHT_VAAYA_FALLBACKS,
  VAAYA_API_ENDPOINT,
  candidateModelsFor,
  hasConfiguredProviderKey,
  providerForCandidate,
} from "../lib/providers.server";
import {
  nativeToolCandidatesFor,
  nativeToolProviderForCandidate,
} from "../lib/nativeToolProviderRouting";
import { normalizeProviderUsage } from "../lib/tokenAccounting";
import { getModelToolCapability } from "../lib/modelToolCapabilities";
import { resolveChatRouting } from "../lib/chatRouting";

// 1. Mode ordering and public metadata
assert.deepEqual(
  NEXO_MODELS.map((m) => m.name),
  ["Low", "Medium", "Light", "Max"],
  "Mode order must be Low -> Medium -> Light -> Max",
);
const lightPublic = getPublicModel("velox-2.0");
assert.ok(lightPublic, "Light mode must be publicly resolvable");
assert.equal(lightPublic.name, "Light");
assert.equal(lightPublic.tier, "Free");
assert.equal(lightPublic.badge, "FREE");
assert.equal(lightPublic.isNew, true, "Light mode must carry isNew: true");
assert.equal(getModelDisplayName("velox-2.0"), "Light");
assert.equal(getModelToolCapability("velox-2.0").displayName, "Light");
const lightRoute = resolveChatRouting({ isCoderMode: false, modelId: "velox-2.0" });
assert.ok(lightRoute);
assert.equal(lightRoute.isCoderMode, false);
assert.equal(lightRoute.usesCoderBudget, false);
assert.equal(lightRoute.requestedLockedCoderModel, false);

// 2. Provider config & strict Vaaya-only routing (no silent fallback to other providers)
assert.equal(VAAYA_API_ENDPOINT, "https://vaaya.ai/api/llm/v1/chat/completions");
assert.equal(LIGHT_PRIMARY_MODEL, "deepseek/deepseek-v4.1-flash:free");
assert.deepEqual(LIGHT_VAAYA_FALLBACKS, ["openai/gpt-oss-120b:free"]);

const lightConfig = INTELLIGENCE_MODE_PROVIDER_CONFIG["velox-2.0"];
assert.equal(lightConfig.provider, "vaaya");
assert.equal(lightConfig.model, "deepseek/deepseek-v4.1-flash:free");
assert.deepEqual(lightConfig.vaayaFallbackModels, ["openai/gpt-oss-120b:free"]);
assert.deepEqual(lightConfig.geminiFallbackModels ?? [], []);
assert.deepEqual(lightConfig.groqFallbackModels ?? [], []);
assert.deepEqual(lightConfig.fallbackModels ?? [], []);

const candidates = candidateModelsFor(lightConfig);
assert.deepEqual(candidates, ["deepseek/deepseek-v4.1-flash:free", "openai/gpt-oss-120b:free"]);
assert.equal(providerForCandidate(lightConfig, "deepseek/deepseek-v4.1-flash:free"), "vaaya");
assert.equal(providerForCandidate(lightConfig, "openai/gpt-oss-120b:free"), "vaaya");

const nativeCandidates = nativeToolCandidatesFor(lightConfig);
assert.deepEqual(nativeCandidates, candidates);
assert.equal(nativeToolProviderForCandidate(lightConfig, "deepseek/deepseek-v4.1-flash:free"), "vaaya");
assert.equal(nativeToolProviderForCandidate(lightConfig, "openai/gpt-oss-120b:free"), "vaaya");

assert.equal(hasConfiguredProviderKey(lightConfig, { openrouter: true, gemini: true, groq: true }), false);
assert.equal(hasConfiguredProviderKey(lightConfig, { openrouter: true, gemini: true, groq: true, vaaya: false }), false);
assert.equal(hasConfiguredProviderKey(lightConfig, { openrouter: false, gemini: false, groq: false, vaaya: true }), true);

// 3. Free Credit weighting: Light > Medium >= Low
assert.ok(FREE_MODE_CREDIT_MULTIPLIERS.light > FREE_MODE_CREDIT_MULTIPLIERS.medium);
assert.ok(FREE_MODE_CREDIT_MULTIPLIERS.light > FREE_MODE_CREDIT_MULTIPLIERS.low);
assert.equal(scaleFreeModeTokens(1000, "low"), 1000);
assert.equal(scaleFreeModeTokens(1000, "medium"), 1000);
assert.equal(scaleFreeModeTokens(1000, "light"), 1500);
assert.equal(maxRawTokensForFreeBudget(1500, "light"), 1000);
assert.equal(maxRawTokensForFreeBudget(0, "light"), 0);

// 4. OpenAI-compatible usage normalization for Vaaya
const usage = normalizeProviderUsage(
  { usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 } },
  "vaaya",
);
assert.deepEqual(usage, {
  promptTokens: 120,
  completionTokens: 80,
  totalTokens: 200,
  source: "provider",
});

// 5. Confidentiality: never leak provider or upstream model names in client-facing files or prompt
const clientFiles = [
  "lib/models.ts",
  "lib/modelDisplay.ts",
  "components/ModelSelectorChip.tsx",
  "components/ModelPicker.tsx",
  "components/ModelsSection.tsx",
  "components/RateLimitationPanel.tsx",
];
for (const rel of clientFiles) {
  const content = readFileSync(resolve(process.cwd(), rel), "utf8");
  assert.doesNotMatch(content, /vaaya|deepseek|gpt-oss/i, `Client file leaked provider/model name: ${rel}`);
}
assert.doesNotMatch(lightConfig.systemPrompt, /vaaya|deepseek|gpt-oss/i, "Light system prompt must not reveal provider/model");

// 6. Verify .env.example documents VAAYA_API_KEY
const envExample = readFileSync(resolve(process.cwd(), ".env.example"), "utf8");
assert.match(envExample, /^VAAYA_API_KEY=/m, ".env.example must include VAAYA_API_KEY=");

console.log("PASS: verify-light-mode.ts");
