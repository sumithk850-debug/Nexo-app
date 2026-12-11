// KYVORIX AI — when may the very first model request be forced to call a tool?
// Pure and dependency-light so it can be verified directly.
//
// Forcing a tool on EVERY routed message turns a single false positive of the
// pattern detectors (a conceptual question that merely contains the word "github")
// into an irrelevant tool call. The first call is forced only when the message
// itself carries an explicit, high-confidence signal; in every other case the model
// chooses ("auto") and may answer directly without any tool.

import { shouldUseWebBrowseIntent } from "./webBrowseIntent";
import { shouldUseWebResearchIntent } from "./webResearchIntent";

const EXPLICIT_URL = /https?:\/\/[^\s<>"')]+/i;
const EXPLICIT_REPO_ACTION = /\b(?:read|open|show|list|fetch|check|look at|look into|analy[sz]e|review|inspect|scan)\b[^.?!\n]{0,60}\b(?:repo|repository|github|file|files|folder|schema|tables?|database|deployments?|vercel|supabase)\b|(?:repo|repository|github|supabase|vercel|schema|tables?|deployments?)\b[^.?!\n]{0,40}\b(?:read|open|show|list|check|analy[sz]e|review|inspect|scan)\b/i;
const SINHALA_ACTION = /(?:බලන්න|කියවන්න|පෙන්වන්න|පරීක්ෂා|විශ්ලේෂණ|සොයන්න|සොයා බලන්න|ලිස්ට්)/;

export interface ToolChoiceContext {
  commandIntent?: boolean;
  approvingPending?: boolean;
}

/** True when the first provider request must call a tool; false lets the model decide (and answer without one). */
export function shouldForceFirstTool(message: string, context: ToolChoiceContext = {}): boolean {
  if (context.commandIntent || context.approvingPending) return true;
  const text = String(message ?? "").slice(0, 4_000);
  if (EXPLICIT_URL.test(text)) return true;
  if (shouldUseWebBrowseIntent(text)) return true;
  if (shouldUseWebResearchIntent(text)) return true;
  if (EXPLICIT_REPO_ACTION.test(text)) return true;
  if (SINHALA_ACTION.test(text) && /github|repo|supabase|vercel|database|schema|tables?|deployment/i.test(text)) return true;
  return false;
}
