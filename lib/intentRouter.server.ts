import "server-only";

import { createHash } from "node:crypto";
import {
  DEFAULT_INTENT_DECISION,
  INTENT_ROUTER_SYSTEM_PROMPT,
  buildIntentRouterUserPrompt,
  parseIntentDecision,
  type IntentDecision,
  type IntentMode,
} from "@/lib/intentRouter";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const VAAYA_ENDPOINT = "https://vaaya.ai/api/llm/v1/chat/completions";
const ROUTER_TIMEOUT_MS = 3_500;
const CACHE_TTL_MS = 120_000;
const CACHE_MAX = 200;

const cache = new Map<string, { at: number; decision: IntentDecision }>();

async function askGemini(system: string, user: string, signal?: AbortSignal): Promise<string | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const response = await fetch(`${GEMINI_API_BASE}/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 320, responseMimeType: "application/json", thinkingConfig: { thinkingBudget: 0 } },
    }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(ROUTER_TIMEOUT_MS)]) : AbortSignal.timeout(ROUTER_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) return null;
  const json = await response.json().catch(() => null);
  const text = (json?.candidates?.[0]?.content?.parts ?? []).map((part: { text?: string }) => part?.text ?? "").join("").trim();
  return text || null;
}

async function askOpenAiCompatible(endpoint: string, key: string | undefined, model: string, system: string, user: string, signal?: AbortSignal): Promise<string | null> {
  if (!key) return null;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 320,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(ROUTER_TIMEOUT_MS)]) : AbortSignal.timeout(ROUTER_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) return null;
  const json = await response.json().catch(() => null);
  const text = json?.choices?.[0]?.message?.content;
  return typeof text === "string" && text.trim() ? text.trim() : null;
}

/** One small JSON question to the first free model that answers, or null. */
export async function askRouterModel(system: string, user: string, signal?: AbortSignal): Promise<string | null> {
  const attempts: Array<() => Promise<string | null>> = [
    () => askGemini(system, user, signal),
    () => askOpenAiCompatible(GROQ_ENDPOINT, process.env.GROQ_API_KEY, "openai/gpt-oss-20b", system, user, signal),
    () => askOpenAiCompatible(OPENROUTER_ENDPOINT, process.env.OPENROUTER_API_KEY, "openrouter/free", system, user, signal),
    () => askOpenAiCompatible(VAAYA_ENDPOINT, process.env.VAAYA_API_KEY, "deepseek/deepseek-v4.1-flash:free", system, user, signal),
  ];
  for (const attempt of attempts) {
    if (signal?.aborted) break;
    try {
      const reply = await attempt();
      if (reply) return reply;
    } catch {
      // try the next free provider
    }
  }
  return null;
}

/**
 * Asks a small free model to route one message. Never throws: on any failure (no key, timeout, bad reply)
 * it returns the safe default, which is ordinary chat with no parallel workers.
 */
export async function decideIntent(input: { text: string; mode?: IntentMode; previousReply?: string; signal?: AbortSignal }): Promise<IntentDecision> {
  const text = String(input.text ?? "").trim();
  if (!text) return { ...DEFAULT_INTENT_DECISION };
  const mode: IntentMode = input.mode ?? "chat";
  const cacheKey = createHash("sha256").update(mode + "\n" + String(input.previousReply ?? "").slice(-600) + "\n" + text).digest("hex");
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { ...hit.decision };

  const user = buildIntentRouterUserPrompt(text, mode, input.previousReply);
  const attempts: Array<() => Promise<string | null>> = [
    () => askGemini(INTENT_ROUTER_SYSTEM_PROMPT, user, input.signal),
    () => askOpenAiCompatible(GROQ_ENDPOINT, process.env.GROQ_API_KEY, "openai/gpt-oss-20b", INTENT_ROUTER_SYSTEM_PROMPT, user, input.signal),
    () => askOpenAiCompatible(OPENROUTER_ENDPOINT, process.env.OPENROUTER_API_KEY, "openrouter/free", INTENT_ROUTER_SYSTEM_PROMPT, user, input.signal),
    () => askOpenAiCompatible(VAAYA_ENDPOINT, process.env.VAAYA_API_KEY, "deepseek/deepseek-v4.1-flash:free", INTENT_ROUTER_SYSTEM_PROMPT, user, input.signal),
  ];
  for (const attempt of attempts) {
    if (input.signal?.aborted) break;
    try {
      const decision = parseIntentDecision(await attempt());
      if (decision) {
        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
        cache.set(cacheKey, { at: Date.now(), decision });
        return { ...decision };
      }
    } catch {
      // try the next free provider
    }
  }
  return { ...DEFAULT_INTENT_DECISION };
}
