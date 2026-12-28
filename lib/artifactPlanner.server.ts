import "server-only";
import {
  defaultExcelPlan,
  defaultPresentationPlan,
  parseExcelPlan,
  parsePresentationPlan,
  type ExcelWorkbookPlan,
  type PresentationDeckPlan,
  type PresentationPlannedSlide,
} from "./artifactPlanner";

export {
  defaultExcelPlan,
  defaultPresentationPlan,
  parseExcelPlan,
  parsePresentationPlan,
  type ExcelWorkbookPlan,
  type PresentationDeckPlan,
  type PresentationPlannedSlide,
};

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const VAAYA_ENDPOINT = "https://vaaya.ai/api/llm/v1/chat/completions";
const PLANNER_TIMEOUT_MS = 12_000;

function makeSignal(caller?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(PLANNER_TIMEOUT_MS);
  return caller ? AbortSignal.any([caller, timeout]) : timeout;
}

async function askGemini(system: string, user: string, maxTokens: number, signal?: AbortSignal): Promise<string | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const response = await fetch(`${GEMINI_API_BASE}/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens, responseMimeType: "application/json", thinkingConfig: { thinkingBudget: 0 } },
    }),
    signal: makeSignal(signal),
    cache: "no-store",
  });
  if (!response.ok) return null;
  const json = await response.json().catch(() => null);
  const text = (json?.candidates?.[0]?.content?.parts ?? []).map((part: { text?: string }) => part?.text ?? "").join("").trim();
  return text || null;
}

async function askOpenAiCompatible(endpoint: string, key: string | undefined, model: string, system: string, user: string, maxTokens: number, signal?: AbortSignal): Promise<string | null> {
  if (!key) return null;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: maxTokens,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
    signal: makeSignal(signal),
    cache: "no-store",
  });
  if (!response.ok) return null;
  const json = await response.json().catch(() => null);
  const text = json?.choices?.[0]?.message?.content;
  return typeof text === "string" && text.trim() ? text.trim() : null;
}

async function runJsonPlanner(system: string, user: string, maxTokens: number, signal?: AbortSignal): Promise<string | null> {
  const attempts: Array<() => Promise<string | null>> = [
    () => askGemini(system, user, maxTokens, signal),
    () => askOpenAiCompatible(GROQ_ENDPOINT, process.env.GROQ_API_KEY, "openai/gpt-oss-20b", system, user, maxTokens, signal),
    () => askOpenAiCompatible(OPENROUTER_ENDPOINT, process.env.OPENROUTER_API_KEY, "openrouter/free", system, user, maxTokens, signal),
    () => askOpenAiCompatible(VAAYA_ENDPOINT, process.env.VAAYA_API_KEY, "deepseek/deepseek-v4.1-flash:free", system, user, maxTokens, signal),
  ];
  for (const attempt of attempts) {
    if (signal?.aborted) break;
    try {
      const raw = await attempt();
      if (raw) return raw;
    } catch {
      // Try next configured provider.
    }
  }
  return null;
}

const EXCEL_PLANNER_SYSTEM = [
  "You plan structured Excel workbooks from a user's natural-language request in any language (English, Sinhala, Singlish, etc.).",
  "Understand the request semantically. Do NOT rely on exact keywords.",
  "Return ONLY a JSON object with:",
  '- "title": short workbook title (2-6 words)',
  '- "currency": 3-letter ISO currency code (default "LKR" unless the user requests another currency)',
  '- "rows": array of 3 to 12 realistic starter entries (or the exact entries the user gave), each an object:',
  '  { "month": full English month name like "January", "type": "Income" or "Expense", "category": concise category label, "amount": non-negative number }',
  "Do not invent sensitive personal data. Use 0 only if the user gave a template with no amounts. Return valid JSON only with no markdown fences.",
].join("\n");

const PRESENTATION_PLANNER_SYSTEM = [
  "You plan structured slide decks from a user's natural-language brief in any language (English, Sinhala, Singlish, etc.).",
  "Understand the topic, intended audience, language, and desired slide count semantically. Do NOT rely on exact keywords.",
  "Return ONLY a JSON object with:",
  '- "title": concise deck title (2-8 words, matching the user language where natural)',
  '- "slides": array of 5 to 12 slides (honoring any slide count requested by the user), each an object:',
  '  { "title": concise slide heading, "body": array of 2-4 crisp bullet points (slide 1 has 1 short subtitle), "layout": one of "title" | "two-column" | "kpi" | "timeline" | "closing" }',
  'Slide 1 must use layout "title" and the final slide must use layout "closing". Return valid JSON only with no markdown fences.',
].join("\n");

export async function planExcelWorkbook(prompt: string, signal?: AbortSignal): Promise<ExcelWorkbookPlan> {
  const raw = await runJsonPlanner(EXCEL_PLANNER_SYSTEM, `User workbook request:\n${prompt.slice(0, 3000)}`, 900, signal);
  return parseExcelPlan(raw) ?? defaultExcelPlan();
}

export async function planPresentationDeck(prompt: string, signal?: AbortSignal): Promise<PresentationDeckPlan> {
  const raw = await runJsonPlanner(PRESENTATION_PLANNER_SYSTEM, `User presentation brief:\n${prompt.slice(0, 3000)}`, 1400, signal);
  return parsePresentationPlan(raw, prompt) ?? defaultPresentationPlan(prompt);
}
