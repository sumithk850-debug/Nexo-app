/**
 * Detects when a chat message asks KYVORIX to clone a repository or run its
 * install / build / lint / test tasks (English, Sinhala and mixed Singlish).
 *
 * The native tool loop forces a tool call, so a false positive would start a
 * real runner job. This detector is therefore precise on purpose:
 *
 *   "run"     an actual request to run something (start the tool)
 *   "ability" a general question about whether KYVORIX can do it (answer "yes",
 *             do not start anything)
 *   "none"    anything else, including how-to questions and requests to write
 *             a script/workflow/test file
 */
export type CommandIntent = "run" | "ability" | "none";

// Sinhala has no \b word boundary in JavaScript, so Sinhala terms are matched as substrings.
const SI_REPO = "(?:රෙස්පොන්සිටොරි|රෙස්පොසිටරි|රෙපොසිටරි|රිපොසිටරි|රෙපොසිටෝරි|රිපොසිටෝරි|රෙපෝ|රිපෝ|රෙපො|රිපො|ගිතුබ්|ගිට්\\s*හබ්|ප්‍රොජෙක්ට්|ප්‍රෝජෙක්ට්)";
const EN_REPO = "(?:repo|repos|repository|repositories|project|codebase|github)";
const SI_DEV = "(?:ටෙස්ට්(?:ර්|ස්|ර්ස්)?|බිල්ඩ්|ලින්ට්|ඉන්ස්ටෝල්|ඩිපෙන්ඩන්සි(?:ස්|ීස්)?|ඩිපෙන්ඩෙන්සි)";
const SI_RUN = "(?:රන්|ධාවනය|ක්‍රියාත්මක|එක්සිකියුට්|කරලා\\s*බලන්න|කර\\s*බලන්න|චෙක්\\s*කරන්න|පරීක්ෂා\\s*කරන්න|පාස්\\s*වෙනවද|පාස්\\s*ද|ෆේල්\\s*ද)";

// Informational questions ("how do I run tests?") are answered, never executed.
const INFO_QUESTION_EN = /^\s*(?:how|what|why|which|where|when)\b|\bhow\s+(?:do|to|can|should|would|does|did|long)\b|\b(?:explain|describe|teach|tell\s+me\s+about)\b/i;
const INFO_QUESTION_SI = /කොහොමද|කොහොමට|කෙසේද|මොකක්ද|ඇයි|පැහැදිලි\s*කරන්න|විස්තර\s*කරන්න/;

// Whether-to-run questions contain valid action words, but are not permission
// to execute anything. Keep this explicit instead of relying on word matches.
const EXECUTION_QUESTION_EN = /^\s*(?:should|can|could|would|will|do|does|did|is|are|am|may|might)\b/i;
const QUESTION_MARK = /[?？]\s*$/;

// Asking for a script/workflow/test *file* is code writing, not running.
const AUTHORING_EN = /\b(?:write|create|generate|draft|make|add|implement|set\s*up|configure|document)\b[^.?!\n]{0,40}\b(?:script|function|code|workflow|pipeline|config|configuration|yaml|yml|command|steps?|docs?|documentation)\b/i;

const ABILITY_EN = /\b(?:can|could|would|will)\s+you\b|\bare\s+you\s+(?:able|capable)\b|\bis\s+it\s+possible\b|\bdo\s+you\s+(?:have|support)\b|\bable\s+to\b/i;
const ABILITY_SI = /පුළුවන්\s*ද|පුලුවන්\s*ද|හැකි\s*ද|හැකිය\s*ද|හැකියාව|බැරි\s*ද|පුළුවන්\s*නේද|පුලුවන්\s*නේද/;

const TOOL_WORDS = "(?:npm|pnpm|yarn|bun|npx|pip3?|python3?|pytest|node|deno|go|cargo|make|cmake|git|docker|curl|wget|bash|sh|ls|cat|grep|find|echo|mkdir|touch|tsc|eslint|prettier|jest|vitest)";

const EN_ACTIONS: RegExp[] = [
  /\b(?:audit|security\s+(?:audit|scan|review)|dependency\s+audit)\b[^.?!\n]{0,80}\b(?:repo(?:sitory)?|project|codebase|app|dependencies|packages|security|code)\b/i,
  /\b(?:run|perform|do)\b[^.?!\n]{0,30}\b(?:a\s+)?(?:security\s+audit|dependency\s+audit|audit)\b/i,
  // A concrete command in backticks, or a well-known tool name, after "run/execute".
  /\b(?:run|execute)\b[^.?!\n]{0,60}`[^`\n]{2,}`/i,
  new RegExp(`\\b(?:run|execute)\\b[^.?!\\n]{0,30}\\b${TOOL_WORDS}\\b`, "i"),
  // Pushing the resulting changes.
  /\bgit\s+push\b/i,
  /\bpush\b[^.?!\n]{0,40}\b(?:changes?|commits?|the\s+(?:fix|code|result|files?)|to\s+(?:main|master|origin|github|the\s+(?:branch|repo|repository)))\b/i,
  new RegExp(`\\bclone\\b[^\\n]{0,120}\\b${EN_REPO}\\b`, "i"),
  /\bclone\b[^\n]{0,60}(?:github\.com|\b[\w.-]+\/[\w.-]+\b)/i,
  /\b(?:run|execute|start|trigger|re-?run|launch)\b[^.?!\n]{0,40}\b(?:tests?|test\s+suites?|specs?|lint(?:er|ing)?|build|ci|pipeline|checks?)\b/i,
  /\b(?:run|execute)\b[^.?!\n]{0,20}\b(?:npm|pnpm|yarn|bun)\b/i,
  /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|build|lint|ci|install)\b/i,
  /\b(?:build|lint|compile|install|test)\b\s+(?:the\s+|my\s+|this\s+|our\s+)?(?:whole\s+|entire\s+)?(?:project|repo|repository|app|codebase|dependencies|packages)\b/i,
  /\b(?:check|verify|confirm|see|find\s+out|tell\s+me)\b[^.?!\n]{0,30}\b(?:tests?|build|lint|ci)\b[^.?!\n]{0,25}\b(?:pass(?:es|ing)?|succeed(?:s)?|work(?:s)?|fail(?:s|ing)?|green|break(?:s)?)\b/i,
  /\b(?:does|do|will|would)\b[^.?!\n]{0,25}\b(?:tests?|build|lint)\b[^.?!\n]{0,20}\b(?:pass|succeed|work|fail)\b/i,
  // Looking at the running app.
  /\b(?:take|capture|grab|get|make|run)\b[^.?!\n]{0,30}\bscreen-?shots?\b[^.?!\n]{0,40}\b(?:app|site|website|web\s*page|pages?|project|repo|repository|ui|frontend)\b/i,
];

const SI_COMMAND = "(?:කමාන්ඩ්|ක්‍රමාන්ඩ්|කමාන්ඩ|command|commands|ස්ක්‍රිප්ට්|script)";
const SI_PUSH = "(?:පුෂ්|push|පුස්)";

function hasSinhalaAction(text: string): boolean {
  if (!/[඀-෿]/.test(text) && !/\bclone\b/i.test(text)) return false;
  // "command එක run කරන්න", "ඔය කමාන්ඩ් එක රන් කරන්න", "වෙනස්කම් push කරන්න"
  if (new RegExp(`${SI_COMMAND}[^\\n]{0,40}${SI_RUN}|${SI_RUN}[^\\n]{0,30}${SI_COMMAND}`, "i").test(text)) return true;
  if (new RegExp(`${SI_PUSH}\\s*(?:කරන්න|කරලා|කරමු)`, "i").test(text) && /[඀-෿]/.test(text) && new RegExp(`${SI_REPO}|\\b${EN_REPO}\\b|වෙනස්කම්|කෝඩ්|branch|main`, "i").test(text)) return true;
  if (/(?:screenshots?|ස්ක්‍රීන්\s?ෂොට්)/i.test(text) && /(?:ඇප්|\bapp\b|\bsite\b|සයිට්|පේජ්|\bpages?\b|\bUI\b|\brepo\b)/i.test(text) && /(?:ගන්න|අරන්|ගන්නවා|\btake\b|\bcapture\b|බලන්න)/i.test(text)) return true;
  if (/(?:audit|security\s*(?:audit|scan|review)|ඕඩිට්|ආරක්ෂක\s*පරීක්ෂා)/i.test(text) && new RegExp(`${SI_REPO}|\\b${EN_REPO}\\b|කෝඩ්|ප්‍රොජෙක්ට්`, "i").test(text)) return true;
  const cloneWord = /ක්ලෝන්|\bclone\b/i.test(text);
  const repoWord = new RegExp(`${SI_REPO}|\\b${EN_REPO}\\b`, "i").test(text);
  if (cloneWord && repoWord) return true;
  const devThenRun = new RegExp(`${SI_DEV}[^\\n]{0,60}${SI_RUN}`, "i");
  const runThenDev = new RegExp(`${SI_RUN}[^\\n]{0,40}${SI_DEV}`, "i");
  return devThenRun.test(text) || runThenDev.test(text);
}

function hasAction(text: string): boolean {
  return EN_ACTIONS.some((pattern) => pattern.test(text)) || hasSinhalaAction(text);
}

export function classifyCommandIntent(input: string): CommandIntent {
  const text = (input ?? "").trim();
  if (!text || text.length > 4_000) return "none";
  if (!hasAction(text)) return "none";
  if (INFO_QUESTION_EN.test(text) || INFO_QUESTION_SI.test(text)) return "none";
  if (EXECUTION_QUESTION_EN.test(text) || QUESTION_MARK.test(text)) return "ability";
  if (AUTHORING_EN.test(text)) return "none";

  const abilityPhrase = ABILITY_EN.test(text) || ABILITY_SI.test(text);
  if (abilityPhrase) return "ability";
  return "run";
}

export function isCommandExecutionIntent(input: string): boolean {
  return classifyCommandIntent(input) === "run";
}
