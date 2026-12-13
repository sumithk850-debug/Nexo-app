import { strict as assert } from "node:assert";
import {
  estimateTokens,
  normalizeProviderUsage,
  resolveTokenUsage,
} from "../lib/tokenAccounting";

const groq = normalizeProviderUsage({
  usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
}, "groq");
assert.equal(groq?.promptTokens, 120);
assert.equal(groq?.completionTokens, 30);
assert.equal(groq?.totalTokens, 150);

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
assert.equal(gemini?.promptTokens, 200);
assert.equal(gemini?.completionTokens, 50);
assert.equal(gemini?.totalTokens, 250);

const geminiSnakeCase = normalizeProviderUsage({
  usage_metadata: { prompt_token_count: 10, candidates_token_count: 5, total_token_count: 15 },
}, "gemini");
assert.equal(geminiSnakeCase?.totalTokens, 15);

const toolOutput = resolveTokenUsage({
  choices: [{ message: { content: null, tool_calls: [{ function: { name: "lookup", arguments: "{\\"q\\":\\"hello\\"}" } }] } }],
}, "groq", "system prompt and user question");
assert.equal(toolOutput.usage, null);
assert.ok(toolOutput.fallbackTokens > estimateTokens("system prompt and user question"));

const geminiToolOutput = resolveTokenUsage({
  candidates: [{ content: { parts: [{ functionCall: { name: "lookup", args: { query: "hello" } } }] } }],
}, "gemini", "system prompt");
assert.equal(geminiToolOutput.usage, null);
assert.ok(geminiToolOutput.fallbackTokens > estimateTokens("system prompt"));

assert.ok(estimateTokens("සිංහල භාෂාව 😀") > 0);
assert.ok(estimateTokens('{"key":"value","count":123}') > 0);
assert.equal(estimateTokens(""), 0);
assert.equal(resolveTokenUsage({ usage: { total_tokens: 12 } }, "groq", "fallback").usage?.totalTokens, 12);

console.log("Provider token accounting checks passed.");
