// KYVORIX AI — fast deterministic check: does this message need a native read-only tool?
// Pure (no server imports) so it can be verified directly with a multilingual corpus.
import { shouldUseWebBrowseIntent } from "./webBrowseIntent";
import { isRepositoryQuestion } from "./githubRepoHeuristics";
import { classifyCommandIntent } from "./commandExecutionIntent";

export function shouldUseNativeTools(text: string): boolean {
  const value = text.trim();
  if (!value || value.length > 12_000) return false;
  if (/(?:\b(?:translate|translation|write\s+(?:a|an)\s+(?:poem|story)|creative\s+writing)\b|^\s*[\d\s()+\-*/.=]+(?:\?|=)|[\d\s()+\-*/.=]+\s*කීයද)/i.test(value)) return false;
  // Tool availability is a model decision, not a keyword decision. For a substantive user turn,
  // enter the tool-capable model round and let it decide whether any tool is relevant. Keep only
  // obvious greetings/acknowledgements out to avoid spending a tool round on small talk.
  if (value.length >= 8 && !/^(?:hi|hello|hey|thanks?|thank you|okay|ok|hello\s+how are you|how are you|හරි|ස්තූතියි|ආයුබෝවන්)[.!?\s]*$/i.test(value)) return true;
  // "Clone the repo and run the tests" and similar requests must reach the
  // command tool. This runs before the code/debug exclusion below, which would
  // otherwise swallow them.
  if (classifyCommandIntent(value) === "run") return true;
  // Looking something up on the web / GitHub and going inside what is found.
  if (shouldUseWebBrowseIntent(value)) return true;
  // Sinhala (or mixed) questions about the user's connected repository.
  if (/[\u0D80-\u0DFF]/.test(value) && isRepositoryQuestion(value)) return true;
  // Sinhala/Singlish question that names a connected service and a thing in it ("supabase tables මොනවාද").
  if (/[\u0D80-\u0DFF]/.test(value) && /\b(?:supabase|vercel|github)\b/i.test(value) && /\b(?:tables?|schema|columns?|projects?|deployments?|files?|status|rows?)\b/i.test(value)) return true;
  if (/\b(?:code|coding|debug|debugging|programming|translate|translation|rewrite|proofread)\b/i.test(value)) return false;
  if (/https?:\/\//i.test(value)) return true;

  const integrationTarget = /\b(?:github|repository|repo|codebase|file path|file|supabase|database|schema|tables?|vercel|deployment|deployments|wikipedia)\b|ගිතුබ්|රෙපෝ|රිපොසිටරි|ගොනුව|ෆයිල්|සුපබේස්|දත්ත සමුදා|ඩේටාබේස්|ටේබල්|ස්කීමා|වර්සල්|ඩිප්ලෝයි|විකිපීඩියා/i.test(value);
  const explicitOperation = /\b(?:read|open|inspect|list|show|check|review|fetch|connect|deploy|deployment status|status of|repository files|file contents)\b|කියවන්න|විවෘත කරන්න|පරීක්ෂා කරන්න|ලැයිස්තුගත|පෙන්වන්න|බලන්න/i.test(value);
  const personalResourceQuery = /\b(?:my|connected|selected)\s+(?:github|repo|repository|supabase|database|vercel)\b/i.test(value)
    && /\b(?:files?|tables?|projects?|deployments?|status|schema)\b/i.test(value);

  const directFileOperation = /\b(?:read|open|inspect|summari[sz]e|analy[sz]e|review)\s+(?:(?:the|this|that|a|an)\s+)?(?:file|document|readme|package\.json)\b/i.test(value)
    || /(?:ෆයිල්|ගොනුව).{0,35}(?:කියව|විවෘත|පරීක්ෂා|සාරාංශ)/i.test(value);

  return directFileOperation || (integrationTarget && explicitOperation) || personalResourceQuery;
}

// A WEAK signal: the message talks about the user's own project/data without any explicit operation word
// ("is my site live?", "මගේ website එක වැඩද?"). The tool loop is entered with the model free to choose
// ("auto") and free to answer without any tool, so an implicit request is not silently ignored
// and a false positive costs one cheap decision instead of an irrelevant tool call.
const WEAK_OWN_RESOURCE = /\b(?:my|our)\s+(?:project|repo(?:sitory)?|app|site|website|database|db|deployment|deploy|code(?:base)?|files?|build|branch|commit|tables?)\b|\b(?:is|are|was|did|does)\s+(?:my|our|the)\s+(?:site|website|app|build|deploy(?:ment)?|database)\b[^.?!]{0,40}\b(?:live|up|down|working|broken|failing|deployed|ready|ok)\b|(?:මගේ|අපේ)\s*(?:project|ප්‍රොජෙක්ට්|සයිට්|site|website|වෙබ්\s?සයිට්|app|ඇප්|ඩේටාබේස්|database|කෝඩ්|code|ෆයිල්|repo|රිපෝ|ඩිප්ලොයි|deployment)/i;

export function hasWeakToolSignal(message: string): boolean {
  return WEAK_OWN_RESOURCE.test(String(message ?? "").slice(0, 4_000));
}
