// KYVORIX AI — gate for the tool-capable model round.
// No wording of the message is inspected. Whether a tool is needed is the model's decision, made from
// the full tool catalog; this gate only rejects input that cannot be a real turn.

export const NATIVE_TOOL_MAX_MESSAGE_CHARS = 12_000;

export function shouldUseNativeTools(text: string): boolean {
  const value = String(text ?? "").trim();
  return value.length > 0 && value.length <= NATIVE_TOOL_MAX_MESSAGE_CHARS;
}
