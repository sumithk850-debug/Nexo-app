/**
 * Provider-neutral token usage normalization.
 *
 * Provider usage is authoritative when present. The fallback estimator is
 * deliberately labeled approximate and is only used when the response has no
 * usable provider usage metadata.
 */
export type TokenProvider = "openrouter" | "groq" | "gemini";

export interface NormalizedTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  source: "provider";
}

export interface TokenUsageResult {
  usage: NormalizedTokenUsage | null;
  fallbackTokens: number;
}

function positiveInteger(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

/** Approximate fallback only; not a substitute for the provider tokenizer. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const segments = text.match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? [];
  let total = 0;
  for (const segment of segments) {
    const chars = Array.from(segment);
    if (/[^\x00-\x7F]/u.test(segment)) {
      // Sinhala and other non-Latin scripts often split into multiple
      // subword tokens. Two code points per estimated token is conservative.
      total += Math.max(1, Math.ceil(chars.length / 2));
    } else if (/^\d+$/u.test(segment)) {
      total += Math.max(1, Math.ceil(segment.length / 3));
    } else if (/^[A-Za-z]+(?:['’][A-Za-z]+)*$/u.test(segment)) {
      total += Math.max(1, Math.ceil(segment.length / 4));
    } else {
      // Punctuation, operators and JSON/code delimiters.
      total += 1;
    }
  }
  return total;
}

function openAiUsage(payload: any): NormalizedTokenUsage | null {
  const usage = payload?.usage;
  if (!usage || typeof usage !== "object") return null;
  const prompt = positiveInteger(usage.prompt_tokens ?? usage.input_tokens);
  const completion = positiveInteger(usage.completion_tokens ?? usage.output_tokens);
  const total = positiveInteger(usage.total_tokens);
  const normalizedTotal = total ?? (prompt !== null && completion !== null ? prompt + completion : null);
  if (normalizedTotal === null) return null;
  return {
    promptTokens: prompt ?? Math.max(0, normalizedTotal - (completion ?? 0)),
    completionTokens: completion ?? 0,
    totalTokens: normalizedTotal,
    source: "provider",
  };
}

function geminiUsage(payload: any): NormalizedTokenUsage | null {
  const usage = payload?.usageMetadata ?? payload?.usage_metadata;
  if (!usage || typeof usage !== "object") return null;
  const prompt = positiveInteger(usage.promptTokenCount ?? usage.prompt_token_count);
  const completion = positiveInteger(usage.candidatesTokenCount ?? usage.candidates_token_count);
  const thoughts = positiveInteger(usage.thoughtsTokenCount ?? usage.thoughts_token_count) ?? 0;
  const total = positiveInteger(usage.totalTokenCount ?? usage.total_token_count);
  const normalizedTotal = total ?? (prompt !== null && completion !== null ? prompt + completion + thoughts : null);
  if (normalizedTotal === null) return null;
  return {
    promptTokens: prompt ?? Math.max(0, normalizedTotal - (completion ?? 0) - thoughts),
    completionTokens: (completion ?? 0) + thoughts,
    totalTokens: normalizedTotal,
    source: "provider",
  };
}

export function normalizeProviderUsage(payload: unknown, provider: TokenProvider): NormalizedTokenUsage | null {
  const value = payload as any;
  return provider === "gemini" ? geminiUsage(value) : openAiUsage(value);
}

export function extractProviderOutputText(payload: unknown, provider: TokenProvider): string {
  const value = payload as any;
  if (provider === "gemini") {
    const parts = value?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return "";
    return parts.map((part: any) => {
      const text = typeof part?.text === "string" ? part.text : "";
      const call = part?.functionCall ?? part?.function_call;
      return text + (call ? JSON.stringify(call) : "");
    }).join("\n");
  }
  const message = value?.choices?.[0]?.message;
  const content = typeof message?.content === "string" ? message.content : "";
  const toolCalls = Array.isArray(message?.tool_calls)
    ? message.tool_calls.map((call: any) => JSON.stringify(call?.function ?? call)).join("\n")
    : [];
  return [content, ...toolCalls].filter(Boolean).join("\n");
}

/** Provider usage wins; otherwise return an explicitly approximate estimate. */
export function resolveTokenUsage(
  payload: unknown,
  provider: TokenProvider,
  fallbackInputText: string,
): TokenUsageResult {
  const usage = normalizeProviderUsage(payload, provider);
  if (usage) return { usage, fallbackTokens: 0 };
  const outputText = extractProviderOutputText(payload, provider);
  return { usage: null, fallbackTokens: estimateTokens(fallbackInputText) + estimateTokens(outputText) };
}
