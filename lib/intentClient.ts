// KYVORIX AI — browser-side call to the model router (/api/intent). No message wording is inspected here.
import { authenticatedFetch } from "@/lib/authFetch";
import { DEFAULT_INTENT_DECISION, parseIntentDecision, type IntentDecision, type IntentMode } from "@/lib/intentRouter";

const CLIENT_TIMEOUT_MS = 3_000;

/** Never throws: any failure (signed out, offline, timeout, bad reply) is ordinary chat with no parallel workers. */
export async function routeIntentOnClient(userId: string | undefined, text: string, mode: IntentMode = "chat", previousReply = ""): Promise<IntentDecision> {
  const message = String(text ?? "").trim();
  if (!userId || !message) return { ...DEFAULT_INTENT_DECISION };
  try {
    const response = await authenticatedFetch("/api/intent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, text: message, mode, previousReply: previousReply.slice(-600) }),
      signal: AbortSignal.timeout(CLIENT_TIMEOUT_MS),
    });
    if (!response.ok) return { ...DEFAULT_INTENT_DECISION };
    const json = await response.json().catch(() => null);
    const decision = json && typeof json === "object" ? parseIntentDecision(JSON.stringify({ ...json, image_prompt: (json as { imagePrompt?: unknown }).imagePrompt })) : null;
    return decision ?? { ...DEFAULT_INTENT_DECISION };
  } catch {
    return { ...DEFAULT_INTENT_DECISION };
  }
}
