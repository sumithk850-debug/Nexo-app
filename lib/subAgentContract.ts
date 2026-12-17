// KYVORIX AI — Parallel Multi-Agent Sub-Worker contract.
// Pure and dependency-free (no "server-only" or "@/" imports) so browser,
// server, and Node verification scripts share the exact same rules.

export const MIN_PARALLEL_SUB_AGENTS = 2;
export const MAX_PARALLEL_SUB_AGENTS = 5;
export const DEFAULT_PARALLEL_SUB_AGENTS = 3;
export const SUB_AGENT_MAX_DURATION_SECONDS = 300;
export const SUB_AGENT_WORKER_SOFT_TIMEOUT_MS = 155_000;
export const SUB_AGENT_MISSION_WORKER_TIMEOUT_MS = 24_000;
export const SUB_AGENT_STAGGER_MS = 250;

export type SubAgentWorkflowMode = "chat" | "coder" | "research" | "mission";
export type SubAgentWorkerStatus = "queued" | "running" | "succeeded" | "failed";

export interface SubAgentTask {
  id: string;
  index: number;
  title: string;
  instruction: string;
  focus: string;
}

export interface SubAgentToolSummary {
  name: string;
  failed: boolean;
  status: string;
  summary: string;
}

export interface SubAgentResult {
  ok: boolean;
  subAgentId: string;
  index: number;
  title: string;
  status: "succeeded" | "failed";
  output: string;
  usedTools: string[];
  toolRuns: SubAgentToolSummary[];
  tokensUsed: number;
  durationMs: number;
  error?: string;
}

export const SUB_AGENT_RUNNING_LABEL = "Sub-agent is running";

export function formatSubAgentRunningStatus(taskTitle?: string, activeCount?: number): string {
  const cleanTitle = typeof taskTitle === "string" ? taskTitle.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 120) : "";
  const countPart = typeof activeCount === "number" && activeCount > 1 ? ` (${activeCount} active)` : "";
  return cleanTitle ? `${SUB_AGENT_RUNNING_LABEL}${countPart} · ${cleanTitle}` : `${SUB_AGENT_RUNNING_LABEL}${countPart}`;
}

export interface ParallelDecisionOptions {
  explicitToggle?: boolean;
  isAutomaticContinuation?: boolean;
  answerNow?: boolean;
  mode?: SubAgentWorkflowMode;
  hasGithubRepo?: boolean;
}

const MULTI_PART_AUDIT_RE =
  /\b(audit|comprehensive|deep\s+research|entire\s+repo|whole\s+repo|all\s+files|codebase|architecture\s+review|security\s+audit|compare|comparison|benchmark|multi[- ]?step|end[- ]?to[- ]?end|full\s+stack|investigate|analyze\s+all|report\s+on)\b/i;

const SINHALA_COMPLEX_RE =
  /(විශාල|සම්පූර්ණ|පරීක්ෂා|සංසන්දනය|විශ්ලේෂණ|ගැඹුරින්|පර්යේෂණ|වැඩසටහන|සියලුම)/;

/**
 * Decides whether a request should fan out across 3-5 parallel Vercel sub-agents.
 * Explicitly toggled requests always qualify (unless trivial <= 6 chars or an
 * automatic continuation/answerNow pass). Large audits, multi-item comparisons,
 * numbered multi-part asks, and deep research qualify automatically.
 */
export function shouldUseParallelSubAgents(prompt: string, options: ParallelDecisionOptions = {}): boolean {
  if (options.isAutomaticContinuation || options.answerNow) return false;
  const clean = typeof prompt === "string" ? prompt.trim() : "";
  if (clean.length < 8) return false;
  if (options.explicitToggle === true) return true;

  if (options.mode === "research" && clean.length >= 24) return true;

  const numberedItems = clean.match(/(?:^|\n)\s*(?:\d+[.)]|[-*•])\s+\S+/g) ?? [];
  if (numberedItems.length >= 3 && clean.length >= 70) return true;

  if (MULTI_PART_AUDIT_RE.test(clean) && clean.length >= 32) return true;
  if (SINHALA_COMPLEX_RE.test(clean) && clean.length >= 28) return true;

  // Long, multi-clause technical or research prompts benefit from parallel slicing.
  if (clean.length >= 320 && /[,;\n]/.test(clean)) return true;

  return false;
}

export function clampSubAgentCount(count: number, min = MIN_PARALLEL_SUB_AGENTS, max = MAX_PARALLEL_SUB_AGENTS): number {
  if (!Number.isFinite(count)) return DEFAULT_PARALLEL_SUB_AGENTS;
  return Math.max(min, Math.min(max, Math.round(count)));
}

export interface SubAgentConversationTurn {
  role: "user" | "assistant";
  content: string;
}

export function sanitizeSubAgentConversationHistory(
  history?: SubAgentConversationTurn[],
  maxTurns = 8,
  maxCharsPerTurn = 1_200,
): SubAgentConversationTurn[] {
  if (!Array.isArray(history) || history.length === 0) return [];
  const clean: SubAgentConversationTurn[] = [];
  for (const item of history.slice(-maxTurns)) {
    if (!item || typeof item !== "object") continue;
    const role = item.role === "assistant" ? "assistant" : item.role === "user" ? "user" : null;
    const content = typeof item.content === "string" ? item.content.trim().slice(0, maxCharsPerTurn) : "";
    if (!role || !content) continue;
    clean.push({ role, content });
  }
  return clean;
}

export function formatSubAgentConversationContext(
  history?: SubAgentConversationTurn[],
  maxChars = 3_500,
): string {
  const turns = sanitizeSubAgentConversationHistory(history);
  if (turns.length === 0) return "";
  const combined = turns
    .map((turn) => `${turn.role === "assistant" ? "Assistant" : "User"}: ${turn.content}`)
    .join("\n\n");
  return combined.length > maxChars ? combined.slice(-maxChars) : combined;
}

export interface SubAgentSynthesisBudgetInput {
  maxUsageTokens: number;
  nativeTokensUsed: number;
  systemPromptChars: number;
  userPromptChars: number;
  minOutputTokens?: number;
  maxOutputTokens?: number;
}

export interface SubAgentSynthesisBudgetResult {
  shouldSynthesize: boolean;
  remainingQuota: number;
  estimatedPromptTokens: number;
  maxOutputTokens: number;
}

export function computeSubAgentSynthesisBudget(
  input: SubAgentSynthesisBudgetInput,
): SubAgentSynthesisBudgetResult {
  const minOutput = input.minOutputTokens ?? 64;
  const maxOutputCap = input.maxOutputTokens ?? 1_600;
  const remainingQuota = Math.floor(input.maxUsageTokens - input.nativeTokensUsed);
  const totalPromptChars = Math.max(0, input.systemPromptChars) + Math.max(0, input.userPromptChars);
  const estimatedPromptTokens = Math.ceil(totalPromptChars / 3.5) + 48;
  const availableOutputTokens = remainingQuota - estimatedPromptTokens;

  if (remainingQuota <= 0 || availableOutputTokens < minOutput) {
    return {
      shouldSynthesize: false,
      remainingQuota: Math.max(0, remainingQuota),
      estimatedPromptTokens,
      maxOutputTokens: 0,
    };
  }

  return {
    shouldSynthesize: true,
    remainingQuota,
    estimatedPromptTokens,
    maxOutputTokens: Math.min(maxOutputCap, availableOutputTokens),
  };
}

export function buildDeterministicSubTasks(prompt: string, requestedCount = DEFAULT_PARALLEL_SUB_AGENTS, conversationContext?: string): SubAgentTask[] {
  const count = clampSubAgentCount(requestedCount);
  const clippedPrompt = prompt.trim().slice(0, 1400);
  const contextSnippet = typeof conversationContext === "string" && conversationContext.trim()
    ? `\n\nPrior conversation context:\n${conversationContext.trim().slice(-1200)}`
    : "";
  const templates: Array<{ title: string; focus: string; instruction: string }> = [
    {
      title: "Core Architecture & Primary Evidence",
      focus: "Inspect the core structure, primary files, or foundational sources relevant to the request.",
      instruction: `Focus on the primary architecture, core files, or main factual sources for this request. Gather concrete evidence (paths, symbols, or cited sources) first.\n\nUser request:\n${clippedPrompt}${contextSnippet}`,
    },
    {
      title: "Deep Implementation & Functional Analysis",
      focus: "Analyze detailed logic, data flow, APIs, comparative aspects, or technical trade-offs.",
      instruction: `Focus on detailed implementation mechanics, data flow, APIs, comparisons, and functional accuracy for this request without repeating surface summaries.\n\nUser request:\n${clippedPrompt}${contextSnippet}`,
    },
    {
      title: "Security, Edge Cases & Verification",
      focus: "Check risks, failure modes, edge cases, performance constraints, and practical recommendations.",
      instruction: `Focus on security risks, failure modes, edge cases, missing checks, and concrete actionable recommendations for this request.\n\nUser request:\n${clippedPrompt}${contextSnippet}`,
    },
    {
      title: "Integration & Cross-System Impact",
      focus: "Trace upstream/downstream dependencies, external integrations, and operational constraints.",
      instruction: `Focus on cross-module dependencies, database/deployment impact, and operational constraints relevant to this request.\n\nUser request:\n${clippedPrompt}${contextSnippet}`,
    },
    {
      title: "Synthesis Angles & Verification Checklist",
      focus: "Verify claims against available evidence and prepare a crisp verification checklist.",
      instruction: `Verify key claims, highlight any unverified assumptions or gaps, and summarize concrete verification steps for this request.\n\nUser request:\n${clippedPrompt}${contextSnippet}`,
    },
  ];

  return templates.slice(0, count).map((item, index) => ({
    id: `subagent-${index + 1}`,
    index,
    title: item.title,
    focus: item.focus,
    instruction: item.instruction,
  }));
}

export function normalizePlannedSubTasks(raw: unknown, prompt: string, maxCount = MAX_PARALLEL_SUB_AGENTS, conversationContext?: string): SubAgentTask[] {
  if (!Array.isArray(raw)) return buildDeterministicSubTasks(prompt, DEFAULT_PARALLEL_SUB_AGENTS, conversationContext);
  const clean: SubAgentTask[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const title = typeof record.title === "string" ? record.title.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 90) : "";
    const instruction = typeof record.instruction === "string" ? record.instruction.trim().slice(0, 1800) : "";
    const focus = typeof record.focus === "string" ? record.focus.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 220) : title;
    if (!title || !instruction) continue;
    const index = clean.length;
    clean.push({
      id: `subagent-${index + 1}`,
      index,
      title,
      focus: focus || title,
      instruction,
    });
    if (clean.length >= maxCount) break;
  }
  return clean.length >= MIN_PARALLEL_SUB_AGENTS ? clean : buildDeterministicSubTasks(prompt, DEFAULT_PARALLEL_SUB_AGENTS, conversationContext);
}

export function computeSubAgentBudget(totalBudgetTokens: number, workerCount: number): number {
  const safeCount = Math.max(1, clampSubAgentCount(workerCount, 1, MAX_PARALLEL_SUB_AGENTS));
  if (!Number.isFinite(totalBudgetTokens) || totalBudgetTokens <= 0) return 1500;
  // Reserve ~35% of the parent budget for planning and final synthesis.
  const workerPool = Math.max(600, Math.floor(totalBudgetTokens * 0.65));
  return Math.max(400, Math.floor(workerPool / safeCount));
}
