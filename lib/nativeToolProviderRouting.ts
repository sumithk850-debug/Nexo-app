export type NativeToolProvider = "openrouter" | "gemini" | "groq" | "vaaya" | "coder_engine";

export interface NativeToolProviderConfig {
  provider: NativeToolProvider;
  model: string;
  geminiFallbackModels?: string[];
  groqFallbackModels?: string[];
  vaayaFallbackModels?: string[];
  fallbackModels?: string[];
}

/** Candidate order must match final-answer routing: primary, Vaaya, Gemini, Groq, then OpenRouter. */
export function nativeToolCandidatesFor(config: NativeToolProviderConfig): string[] {
  return [...new Set([
    config.model,
    ...(config.vaayaFallbackModels ?? []),
    ...(config.geminiFallbackModels ?? []),
    ...(config.groqFallbackModels ?? []),
    ...(config.fallbackModels ?? []),
  ])];
}

/** Resolve each native-tool candidate to the provider that owns its configured route. */
export function nativeToolProviderForCandidate(
  config: NativeToolProviderConfig,
  candidate: string,
): NativeToolProvider {
  if (candidate === config.model) return config.provider;
  if (config.vaayaFallbackModels?.includes(candidate)) return "vaaya";
  if (config.geminiFallbackModels?.includes(candidate)) return "gemini";
  if (config.groqFallbackModels?.includes(candidate)) return "groq";
  return "openrouter";
}
