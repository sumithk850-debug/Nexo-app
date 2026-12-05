/**
 * Decides whether a chat message is the user's permission for a pending command or push.
 *
 * This runs on the server against the user's real latest message. The model never decides
 * that the user approved: when in doubt the answer is "unclear" and nothing runs.
 */
export type ApprovalReply = "approve" | "refuse" | "unclear";

// English words need word boundaries; JavaScript's \b does not work next to Sinhala letters.
const REFUSAL = /\b(?:no|nope|nah|don'?t|do not|dont|stop|cancel|abort|never|wait|hold on|not yet|later)\b|එපා|නැහැ|නෑ|නවත්වන්න|නවත්තන්න|ටිකක් ඉන්න|අවසර නැ/i;

/** Clear statements of permission. Accepted in a longer message. */
const STRONG = /\b(?:approved?|go ahead|do it|run it|proceed|confirmed?|permission granted|i (?:give|grant) (?:you )?(?:permission|approval|access)|you (?:have|got) (?:my )?(?:permission|approval))\b|අවසරය? (?:ලබා )?දෙනවා|අවසරය? තියෙනවා|අනුමත|ඉදිරියට|run කරන්න|රන් කරන්න|push කරන්න|පුෂ් කරන්න/i;

/** Short answers. Only accepted when they are (nearly) the whole message. */
const PAD = "[\\s.,!~-]*";
const WEAK = new RegExp("^" + PAD + "(?:yes|yep|yeah|yup|yea|ok|okay|sure|y|ඔව්|ඔවු|ඔව|හරි|හොඳයි|හරි හරි|ඔව් ඔව්)" + PAD + "(?:please|pls|thanks|thank you|ස්තුතියි)?" + PAD + "$", "i");

const MAX_REPLY_CHARS = 300;
const MAX_WEAK_CHARS = 40;

export function classifyApprovalReply(text: unknown): ApprovalReply {
  if (typeof text !== "string") return "unclear";
  const value = text.trim();
  if (!value || value.length > MAX_REPLY_CHARS) return "unclear";
  if (REFUSAL.test(value)) return "refuse";
  // A question ("can you run it?") is not permission.
  if (/\?\s*$/.test(value)) return "unclear";
  if (value.length <= MAX_WEAK_CHARS && WEAK.test(value)) return "approve";
  return STRONG.test(value) ? "approve" : "unclear";
}

export function isApprovalReply(text: unknown): boolean {
  return classifyApprovalReply(text) === "approve";
}
