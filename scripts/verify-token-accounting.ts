import { strict as assert } from "node:assert";
import { normalizeProviderUsage, requireProviderUsage } from "../lib/tokenAccounting";

const groq = normalizeProviderUsage({
  usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
}, "groq");
assert.deepEqual(groq, { promptTokens: 120, completionTokens: 30, totalTokens: 150, source: "provider" });

const openrouter = normalizeProviderUsage({
  usage: { input_tokens: 80, output_tokens: 20, total_tokens: 100 },
}, "openrouter");
assert.equal(openrouter?.totalTokens, 100);

const gemini = normalizeProviderUsage({
  usageMetadata: {
    promptTokenCount: 200,
    candidatesTokenCount: 40,
    thoughtsTokenCount: 10,
    totalTokenCount: 250,
  },
}, "gemini");
assert.deepEqual(gemini, { promptTokens: 200, completionTokens: 50, totalTokens: 250, source: "provider" });

const geminiSnakeCase = normalizeProviderUsage({
  usage_metadata: { prompt_token_count: 10, candidates_token_count: 5, total_token_count: 15 },
}, "gemini");
assert.equal(geminiSnakeCase?.totalTokens, 15);

const missingUsage = { choices: [{ message: { content: null, tool_calls: [{ function: { name: "lookup", arguments: JSON.stringify({ q: "hello" }) } }] } }] };
assert.equal(normalizeProviderUsage(missingUsage, "groq"), null);
assert.throws(() => requireProviderUsage(missingUsage, "groq"), /usage metadata missing/i);

const geminiToolPayload = { candidates: [{ content: { parts: [{ functionCall: { name: "lookup", args: { query: "hello" } } }] } }] };
assert.equal(normalizeProviderUsage(geminiToolPayload, "gemini"), null);
assert.throws(() => requireProviderUsage(geminiToolPayload, "gemini"), /usage metadata missing/i);

assert.equal(requireProviderUsage({ usage: { total_tokens: 12 } }, "groq").totalTokens, 12);
console.log("Provider token accounting checks passed.");
