export interface ParsedNativeToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  validArguments: boolean;
  /** Position in the provider's tool_calls array, so the reply can be matched back to it. */
  rawIndex?: number;
}
const MAX_PARSED_CALLS = 8;
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
export function parseOpenRouterToolCalls(payload: unknown): ParsedNativeToolCall[] {
  const calls = (payload as { choices?: Array<{ message?: { tool_calls?: unknown[] } }> } | null)?.choices?.[0]?.message?.tool_calls;
  if (!Array.isArray(calls)) return [];
  const seen = new Set<string>();
  return calls.slice(0, MAX_PARSED_CALLS).flatMap((raw, rawIndex) => {
    if (!isRecord(raw) || !isRecord(raw.function)) return [];
    const name = typeof raw.function.name === "string" ? raw.function.name.trim().slice(0, 100) : "";
    if (!name) return [];
    // Every call needs its own id: two calls of the same tool without ids (or with a repeated id) would otherwise share one result.
    let id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 120) : "tool-" + name + "-" + rawIndex;
    if (seen.has(id)) id = id.slice(0, 110) + "-" + rawIndex;
    seen.add(id);
    try {
      const parsed = typeof raw.function.arguments === "string" ? JSON.parse(raw.function.arguments || "{}") as unknown : raw.function.arguments ?? {};
      return [{ id, name, args: isRecord(parsed) ? parsed : {}, validArguments: isRecord(parsed), rawIndex }];
    } catch {
      return [{ id, name, args: {}, validArguments: false, rawIndex }];
    }
  });
}
/**
 * Returns the assistant message to send back with every tool call carrying the unique id used for its result.
 * A provider rejects the next request when a tool_call has no matching tool message, so calls that were not parsed
 * are removed from the echoed message instead of being left unanswered.
 */
export function echoAssistantToolCalls(message: unknown, calls: ParsedNativeToolCall[]): Record<string, unknown> {
  const base = isRecord(message) ? message : { role: "assistant", content: null };
  const raw = Array.isArray(base.tool_calls) ? base.tool_calls : [];
  const tool_calls = calls.flatMap((call) => {
    const original = typeof call.rawIndex === "number" ? raw[call.rawIndex] : undefined;
    if (!isRecord(original)) return [];
    return [{ ...original, id: call.id, type: "function" }];
  });
  return { ...base, role: "assistant", tool_calls };
}
export function parseGeminiToolCalls(payload: unknown): ParsedNativeToolCall[] {
  const parts = (payload as { candidates?: Array<{ content?: { parts?: unknown[] } }> } | null)?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return [];
  return parts.filter((part) => isRecord(part) && isRecord(part.functionCall) && typeof part.functionCall.name === "string")
    .slice(0, 3).map((part, index) => {
      const call = (part as { functionCall: { name: string; args?: unknown } }).functionCall;
      const validArguments = call.args === undefined || isRecord(call.args);
      return { id: "gemini-tool-" + (index + 1), name: call.name.trim().slice(0, 100), args: isRecord(call.args) ? call.args : {}, validArguments };
    }).filter((call) => call.name.length > 0);
}
export function isReadableWebPageResult(content: string): boolean {
  const normalized = content.trim();
  return normalized.length > 0 && !/\(Could not read this link:/i.test(normalized);
}
