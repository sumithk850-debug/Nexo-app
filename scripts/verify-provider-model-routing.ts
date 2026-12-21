import assert from "node:assert/strict";
import { nativeToolCandidatesFor, nativeToolProviderForCandidate } from "../lib/nativeToolProviderRouting";
import {
  PROVIDER_CONFIG,
  INTELLIGENCE_MODE_PROVIDER_CONFIG,
  candidateModelsFor,
  providerForCandidate,
  hasConfiguredProviderKey,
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
