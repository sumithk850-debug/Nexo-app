/** Provider-reported usage normalization. No estimated usage is returned. */
export type TokenProvider = "openrouter" | "groq" | "gemini";

export interface NormalizedTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  source: "provider";
}

function positiveInteger(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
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

export function requireProviderUsage(payload: unknown, provider: TokenProvider): NormalizedTokenUsage {
  const usage = normalizeProviderUsage(payload, provider);
  if (!usage) throw new Error(`Provider usage metadata missing for ${provider}; refusing to record an estimate as actual usage.`);
  return usage;
}
