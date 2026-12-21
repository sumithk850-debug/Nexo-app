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
  assert.equal(config.provider, "gemini", name + " must use Gemini as the primary provider");
  assert.equal(config.model, "gemini-3.1-flash-lite", name + " must use Gemini 3.1 Flash-Lite");
  assert.deepEqual(config.groqFallbackModels, ["openai/gpt-oss-120b"], name + " must recover on GPT-OSS 120B via Groq");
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

assert.equal(PROVIDER_CONFIG["craft-v3"].provider, "gemini");
assert.equal(PROVIDER_CONFIG["craft-v3"].model, "gemini-3.8-flash", "Craft V3 Lite must use Gemini 3.8 Flash");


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
assert.equal(CRAFT_V5_PROVIDER_CONFIG.provider, "gemini");
assert.equal(CRAFT_V5_PROVIDER_CONFIG.model, "gemini-4-hydrogen");
assert.deepEqual(candidateModelsFor(CRAFT_V5_PROVIDER_CONFIG).slice(0, 3), ["gemini-4-hydrogen", "gemini-3.8-flash", "openai/gpt-oss-120b"]);
assert.equal(providerForCandidate(CRAFT_V5_PROVIDER_CONFIG, "gemini-3.8-flash"), "gemini");
assert.equal(providerForCandidate(CRAFT_V5_PROVIDER_CONFIG, "openai/gpt-oss-120b"), "groq");
import { readFileSync as readSrc } from "node:fs";
for (const file of ["components/CoderModelSelector.tsx", "components/CraftV5LaunchScreen.tsx", "components/RateLimitationPanel.tsx", "lib/modelDisplay.ts", "lib/coderModels.ts"]) {
  assert.ok(!/hydrogen/i.test(readSrc(file, "utf8")), file + " must not mention the internal Craft V5 engine");
}
