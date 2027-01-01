import assert from "node:assert/strict";
import { nativeToolCandidatesFor, nativeToolProviderForCandidate } from "../lib/nativeToolProviderRouting";
import {
  PROVIDER_CONFIG,
  INTELLIGENCE_MODE_PROVIDER_CONFIG,
  candidateModelsFor,
  providerForCandidate,
  hasConfiguredProviderKey,
  CRAFT_V5_PROVIDER_CONFIG,
} from "../lib/providers.server";

const low = INTELLIGENCE_MODE_PROVIDER_CONFIG["nexio-1.1"];
const medium = INTELLIGENCE_MODE_PROVIDER_CONFIG["spadec-3.5"];
const galexMedium = INTELLIGENCE_MODE_PROVIDER_CONFIG["galex-4.0"];
const max = INTELLIGENCE_MODE_PROVIDER_CONFIG["brainex-10.8"];

for (const [name, config] of [["Low", low], ["Medium", medium], ["Galex Medium", galexMedium]] as const) {
  assert.equal(config.provider, "groq", name + " must use Groq as the primary provider");
  assert.equal(config.model, "openai/gpt-oss-120b", name + " must use GPT-OSS 120B");
  assert.deepEqual(config.geminiFallbackModels, ["gemini-3.1-flash-lite"], name + " must fall back to Gemini 3.1 Flash-Lite");
  assert.deepEqual(config.fallbackModels, [], name + " must not silently route to OpenRouter");
}

assert.equal(max.provider, "gemini", "Max must use Gemini as its primary provider");
assert.equal(max.model, "gemini-3.8-flash", "Max must use Gemini 3.8 Flash");
assert.deepEqual(max.groqFallbackModels, ["openai/gpt-oss-120b"], "Max must retain GPT-OSS 120B as a Groq recovery route");
assert.equal(providerForCandidate(max, "openai/gpt-oss-120b"), "groq");
const nativeMaxCandidates = nativeToolCandidatesFor(max);
assert.deepEqual(nativeMaxCandidates.slice(0, 2), ["gemini-3.8-flash", "openai/gpt-oss-120b"]);
assert.equal(nativeToolProviderForCandidate(max, "gemini-3.8-flash"), "gemini");
assert.equal(nativeToolProviderForCandidate(max, "openai/gpt-oss-120b"), "groq");

assert.deepEqual(candidateModelsFor(max).slice(0, 2), ["gemini-3.8-flash", "openai/gpt-oss-120b"]);

assert.equal(PROVIDER_CONFIG["craft-v3"].provider, "coder_engine");
assert.equal(providerForCandidate(PROVIDER_CONFIG["craft-v3"], "gemini-3.8-flash"), "gemini");
assert.equal(providerForCandidate(PROVIDER_CONFIG["craft-v3"], "openai/gpt-oss-120b"), "groq");
assert.equal(
  hasConfiguredProviderKey(PROVIDER_CONFIG["craft-v3"], { openrouter: false, gemini: false, groq: false, coder_engine: true }),
  true,
  "Code Mode must pass the provider-key gate when only CODER_ENGINE_API_KEY is available",
);


assert.equal(
  hasConfiguredProviderKey(max, { openrouter: false, gemini: false, groq: true }),
  true,
  "Max must pass the provider-key gate when only its configured Groq fallback key is available",
);
assert.equal(
  hasConfiguredProviderKey(max, { openrouter: false, gemini: false, groq: false }),
  false,
  "Max must fail the provider-key gate when no configured provider key is available",
);
assert.equal(
  hasConfiguredProviderKey(low, { openrouter: false, gemini: true, groq: false }),
  true,
  "Low must pass the provider-key gate when its configured Gemini fallback key is available",
);
assert.equal(
  hasConfiguredProviderKey(low, { openrouter: false, gemini: false, groq: false }),
  false,
  "Low must fail the provider-key gate when no configured provider key is available",
);

console.log("Provider model routing checks passed.");

// Craft V5 uses a dedicated internal engine whose model id is never exposed to clients.
assert.equal(CRAFT_V5_PROVIDER_CONFIG.provider, "coder_engine");
assert.equal(CRAFT_V5_PROVIDER_CONFIG.model, PROVIDER_CONFIG["craft-v3"].model, "All Code Mode profiles must share the private engineering engine");
assert.deepEqual(candidateModelsFor(CRAFT_V5_PROVIDER_CONFIG).slice(1, 3), ["gemini-3.8-flash", "openai/gpt-oss-120b"]);
assert.equal(providerForCandidate(CRAFT_V5_PROVIDER_CONFIG, "gemini-3.8-flash"), "gemini");
assert.equal(providerForCandidate(CRAFT_V5_PROVIDER_CONFIG, "openai/gpt-oss-120b"), "groq");
import { readFileSync as readSrc } from "node:fs";
for (const file of ["components/CoderModelSelector.tsx", "components/CraftV5LaunchScreen.tsx", "components/RateLimitationPanel.tsx", "lib/modelDisplay.ts", "lib/coderModels.ts", "lib/models.ts", "app/page.tsx"]) {
  const src = readSrc(file, "utf8");
  assert.ok(!/helium/i.test(src), file + " must not mention the internal Craft V5 engine");
  assert.ok(!/dl\.new|dl_sk_|deepseek|openrelay|v4\.1-flash/i.test(src), file + " must not leak the private Code Mode provider or model");
}
