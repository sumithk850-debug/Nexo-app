// KYVORIX AI — fast deterministic check: does this message need a native read-only tool?
// Pure (no server imports) so it can be verified directly with a multilingual corpus.
import { shouldUseWebBrowseIntent } from "./webBrowseIntent";
import { isRepositoryQuestion } from "./githubRepoHeuristics";
import { classifyCommandIntent } from "./commandExecutionIntent";

export function shouldUseNativeTools(text: string): boolean {
  const value = text.trim();
  if (!value || value.length > 12_000) return false;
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
