import "server-only";
import { randomUUID } from "node:crypto";
import { createActionEvent, transitionAction, type ActionEvent } from "@/lib/actionEngine";
import { consumeSubAgentControls } from "@/lib/subAgentControl.server";
import type { NexoModelId } from "@/lib/models";
import type { ProgressTrackerLike } from "@/lib/progressStream.server";
import {
  candidateModelsFor,
  INTELLIGENCE_MODE_PROVIDER_CONFIG,
  PROVIDER_CONFIG,
  providerForCandidate,
  type ProviderConfig,
} from "@/lib/providers.server";
import { signSubAgentToken, SUB_AGENT_SIG_HEADER } from "@/lib/subAgentAuth.server";
import {
  buildDeterministicSubTasks,
  clampSubAgentCount,
  computeSubAgentBudget,
  DEFAULT_PARALLEL_SUB_AGENTS,
  formatSubAgentConversationContext,
  formatSubAgentRunningStatus,
  MAX_PARALLEL_SUB_AGENTS,
  normalizePlannedSubTasks,
  SUB_AGENT_MISSION_WORKER_TIMEOUT_MS,
  SUB_AGENT_STAGGER_MS,
  SUB_AGENT_WORKER_SOFT_TIMEOUT_MS,
  sanitizeSubAgentConversationHistory,
  type SubAgentConversationTurn,
  type SubAgentResult,
  type SubAgentTask,
  type SubAgentWorkflowMode,
} from "@/lib/subAgentContract";
import { normalizeProviderUsage } from "@/lib/tokenAccounting";

const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const VAAYA_ENDPOINT = "https://vaaya.ai/api/llm/v1/chat/completions";
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export interface ParallelOrchestrationInput {
  originUrl: string;
  runId?: string;
  prompt: string;
  mode: SubAgentWorkflowMode;
  modelId: NexoModelId;
  coderModel?: string;
  userId?: string;
  sessionId: string;
  githubEnabled: boolean;
  conversationHistory?: SubAgentConversationTurn[];
  sharedContext?: string;
  languageHint?: "si" | "en";
  totalTokenBudget: number;
  webResearchAlreadyDone?: boolean;
  requestedWorkers?: number;
  workerTimeoutMs?: number;
  softDeadlineAt?: number;
  progress?: ProgressTrackerLike;
  onProgressFlush?: () => Promise<void> | void;
  signal?: AbortSignal;
}

export interface ParallelOrchestrationOutput {
  runId: string;
  tasks: SubAgentTask[];
  results: SubAgentResult[];
  contextBlock: string;
  usedTools: string[];
  actionEvents: ActionEvent[];
  tokenRequests: string[];
  totalTokensUsed: number;
  succeededCount: number;
  failedCount: number;
}

function parseJsonArrayFromText(raw: string): unknown {
  const cleaned = raw.replace(/^\uFEFF/, "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function callFastPlanner(input: {
  prompt: string;
  conversationContext?: string;
  sharedContext?: string;
  mode: SubAgentWorkflowMode;
  modelId: NexoModelId;
  requestedWorkers?: number;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<{ tasks: SubAgentTask[]; tokensUsed: number }> {
  const vaayaKey = process.env.VAAYA_API_KEY;
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  const targetCount = clampSubAgentCount(input.requestedWorkers ?? DEFAULT_PARALLEL_SUB_AGENTS);

  const systemPrompt = [
    "You are KYVORIX Parallel Task Planner.",
    `Split the user's request into 3 to ${MAX_PARALLEL_SUB_AGENTS} independent, non-overlapping sub-tasks that can execute simultaneously in parallel sub-agent workers.`,
    "If prior conversation context is supplied, resolve any follow-up references (such as 'it', 'that PR', 'those files') from it so every worker instruction is self-contained and unambiguous.",
    "Return ONLY a JSON array of objects, each with string keys:",
    '- "title": short 3-7 word English task label (shown live beside "Sub-agent is running")',
    '- "focus": one concise sentence explaining this worker slice',
    '- "instruction": complete self-contained instructions for this worker (include any needed target paths/topics/questions from the prompt)',
    "Do not include markdown fences or extra text.",
  ].join("\n");

  const userPrompt = [
    `Mode: ${input.mode}`,
    `Preferred sub-agent count: ${targetCount}`,
    input.conversationContext
      ? `Recent conversation context (prior turns — resolve follow-up references from this):\n${input.conversationContext}`
      : "",
    input.sharedContext
      ? `Shared workspace/research context (summary):\n${input.sharedContext.slice(0, 1500)}`
      : "",
    `Latest user request:\n${input.prompt.slice(0, 2800)}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const config: ProviderConfig =
    input.mode === "mission"
      ? {
          provider: "openrouter",
          model: "openrouter/free",
          fallbackModels: ["google/gemma-4-31b-it:free", "openai/gpt-oss-20b:free"],
          systemPrompt,
        }
      : INTELLIGENCE_MODE_PROVIDER_CONFIG[input.modelId] ?? INTELLIGENCE_MODE_PROVIDER_CONFIG["spadec-3.5"];

  const candidates = candidateModelsFor(config);
  for (const candidateModel of candidates) {
    if (input.signal?.aborted) break;
    const provider = providerForCandidate(config, candidateModel);
    const apiKey = provider === "vaaya" ? vaayaKey : provider === "groq" ? groqKey : provider === "gemini" ? geminiKey : openRouterKey;
    if (!apiKey) continue;
    const useVaaya = provider === "vaaya";
    const useGemini = provider === "gemini";
    const useGroq = provider === "groq";

    try {
      const response = await fetch(
        useGemini
          ? `${GEMINI_API_BASE}/${encodeURIComponent(candidateModel)}:generateContent?key=${encodeURIComponent(apiKey)}`
          : useVaaya
            ? VAAYA_ENDPOINT
            : useGroq
              ? GROQ_ENDPOINT
              : OPENROUTER_ENDPOINT,
        {
          method: "POST",
          headers: useGemini
            ? { "Content-Type": "application/json" }
            : {
                "Content-Type": "application/json",
                Authorization: `Bearer ${apiKey}`,
                ...(useGroq || useVaaya ? {} : { "HTTP-Referer": "https://nexo-app-delta.vercel.app", "X-Title": "KYVORIX AI Planner" }),
              },
          body: JSON.stringify(
            useGemini
              ? {
                  system_instruction: { parts: [{ text: systemPrompt }] },
                  contents: [{ role: "user", parts: [{ text: userPrompt }] }],
                  generationConfig: {
                    temperature: 0.2,
                    maxOutputTokens: 900,
                    ...(/^gemini-3\.(?:1-flash-lite|8-flash)$/.test(candidateModel)
                      ? {
                          thinkingConfig: {
                            thinkingLevel:
                              input.modelId === "nexio-1.1"
                                ? "LOW"
                                : input.modelId === "brainex-10.8" || input.mode === "coder"
                                  ? "HIGH"
                                  : "MEDIUM",
                          },
                        }
                      : /gemini-2\.5/.test(candidateModel)
                        ? { thinkingConfig: { thinkingBudget: 0 } }
                        : {}),

                  },
                }
              : {
                  model: candidateModel,
                  stream: false,
                  temperature: 0.2,
                  ...(useGroq
                    ? { max_completion_tokens: 900, reasoning_effort: "low", include_reasoning: false }
                    : { max_tokens: 900 }),
                  messages: [
                    { role: "system", content: systemPrompt },
                    { role: "user", content: userPrompt },
                  ],
                },
          ),
          signal: AbortSignal.any([
            AbortSignal.timeout(Math.max(4_000, Math.min(12_000, input.timeoutMs))),
            ...(input.signal ? [input.signal] : []),
          ]),
          cache: "no-store",
        },
      );
      if (!response.ok) continue;
      const payload = await response.json().catch(() => null);
      const usage = normalizeProviderUsage(payload, provider);
      const rawText = useGemini
        ? (payload?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p?.text ?? "").join("")
        : typeof payload?.choices?.[0]?.message?.content === "string"
          ? payload.choices[0].message.content
          : "";
      const parsed = parseJsonArrayFromText(rawText);
      if (Array.isArray(parsed) && parsed.length >= 2) {
        return {
          tasks: normalizePlannedSubTasks(parsed, input.prompt, MAX_PARALLEL_SUB_AGENTS, input.conversationContext),
          tokensUsed: usage?.totalTokens ?? 0,
        };
      }
    } catch {
      // Fall back to deterministic split below.
    }
  }

  return {
    tasks: buildDeterministicSubTasks(input.prompt, targetCount, input.conversationContext),
    tokensUsed: 0,
  };
}

function resolveWorkerUrl(originUrl: string): string {
  try {
    return new URL("/api/internal/sub-agent", originUrl).toString();
  } catch {
    return "";
  }
}

export async function runParallelSubAgents(input: ParallelOrchestrationInput): Promise<ParallelOrchestrationOutput> {
  const startedAt = Date.now();
  const runId = (input.runId ?? randomUUID()).slice(0, 80);
  input.progress?.setSubAgentRunId?.(runId);
  const conversationHistory = sanitizeSubAgentConversationHistory(input.conversationHistory);
  const conversationContext = formatSubAgentConversationContext(conversationHistory, 3_500);
  const remainingOverall = input.softDeadlineAt ? Math.max(15_000, input.softDeadlineAt - startedAt) : SUB_AGENT_WORKER_SOFT_TIMEOUT_MS;
  const planBudgetMs = Math.min(11_000, Math.floor(remainingOverall * 0.25));

  const planned =
    input.mode === "mission" && remainingOverall < 28_000
      ? { tasks: buildDeterministicSubTasks(input.prompt, clampSubAgentCount(input.requestedWorkers ?? 3, 2, 3), conversationContext), tokensUsed: 0 }
      : await callFastPlanner({
          prompt: input.prompt,
          conversationContext,
          sharedContext: input.sharedContext,
          mode: input.mode,
          modelId: input.modelId,
          requestedWorkers: input.requestedWorkers,
          timeoutMs: planBudgetMs,
          signal: input.signal,
        });

  const tasks = planned.tasks;
  let totalTokensUsed = planned.tokensUsed;
  const workerBudgetTokens = computeSubAgentBudget(Math.max(1_000, input.totalTokenBudget - totalTokensUsed), tasks.length);
  const workerTimeoutMs = Math.min(
    input.workerTimeoutMs ?? (input.mode === "mission" ? SUB_AGENT_MISSION_WORKER_TIMEOUT_MS : SUB_AGENT_WORKER_SOFT_TIMEOUT_MS),
    Math.max(12_000, (input.softDeadlineAt ? input.softDeadlineAt - Date.now() : SUB_AGENT_WORKER_SOFT_TIMEOUT_MS) - 4_000),
  );

  const workerUrl = resolveWorkerUrl(input.originUrl);
  const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET ?? "";
  const actionMap = new Map<string, ActionEvent>();
  const collectedEvents: ActionEvent[] = [];
  const activeTaskTitles = new Map<string, string>();

  const updateRunningHeadline = () => {
    const titles = [...activeTaskTitles.values()];
    if (titles.length > 0) {
      input.progress?.setHeadline(formatSubAgentRunningStatus(titles[0], titles.length), { force: true });
    }
  };

  for (const task of tasks) {
    activeTaskTitles.set(task.id, task.title);
    input.progress?.start("subagent", { id: task.id, detail: task.title });
    const running = createActionEvent({
      id: `subagent:${task.id}`,
      provider: "custom",
      operation: "sub_agent_worker",
      target: task.title,
      summary: `Sub-agent is running · ${task.title}`,
    }, "running");
    actionMap.set(task.id, running);
    collectedEvents.push(running);
    input.progress?.addEvent(running);
  }
  updateRunningHeadline();
  await Promise.resolve(input.onProgressFlush?.()).catch(() => {});

  const results: SubAgentResult[] = new Array(tasks.length);
  const usedToolsSet = new Set<string>();
  const tokenRequestsSet = new Set<string>();

  await Promise.allSettled(
    tasks.map(async (task, index) => {
      if (index > 0) {
        await new Promise((resolve) => setTimeout(resolve, SUB_AGENT_STAGGER_MS * index));
      }
      if (input.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const controls = await consumeSubAgentControls(runId, task.id);
      const workerStart = Date.now();
      if (controls.some((c) => c.action === "skip")) {
        const skippedResult: SubAgentResult = {
          ok: false,
          subAgentId: task.id,
          index: task.index,
          title: task.title,
          status: "failed",
          output: "",
          usedTools: [],
          toolRuns: [],
          tokensUsed: 0,
          durationMs: Date.now() - workerStart,
          error: "Skipped by user mid-flight.",
        };
        results[index] = skippedResult;
        activeTaskTitles.delete(task.id);
        input.progress?.fail("subagent", { id: task.id, detail: `${task.title} (skipped)` });
        updateRunningHeadline();
        await Promise.resolve(input.onProgressFlush?.()).catch(() => {});
        return;
      }

      const steerInstructions = controls
        .filter((c) => c.action === "steer" && c.instruction)
        .map((c) => c.instruction);
      const effectiveTask: SubAgentTask = steerInstructions.length > 0
        ? {
            ...task,
            instruction: `${task.instruction}\n\n[LIVE USER STEERING DIRECTIVE]\n${steerInstructions.join("\n")}`.slice(0, 3_000),
          }
        : task;

      const token = signSubAgentToken({
        userId: input.userId,
        sessionId: input.sessionId,
        subAgentId: task.id,
      });

      let result: SubAgentResult;
      let childEvents: ActionEvent[] = [];

      if (!workerUrl || !token) {
        result = {
          ok: false,
          subAgentId: task.id,
          index: task.index,
          title: task.title,
          status: "failed",
          output: "",
          usedTools: [],
          toolRuns: [],
          tokensUsed: 0,
          durationMs: Date.now() - workerStart,
          error: "Sub-agent worker dispatch configuration missing.",
        };
      } else {
        try {
          const response = await fetch(workerUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              [SUB_AGENT_SIG_HEADER]: token,
              ...(bypassSecret ? { "x-vercel-protection-bypass": bypassSecret } : {}),
            },
            body: JSON.stringify({
              runId,
              sessionId: input.sessionId,
              task: effectiveTask,
              mode: input.mode,
              modelId: input.modelId,
              coderModel: input.coderModel,
              githubEnabled: input.githubEnabled,
              ...(conversationHistory.length > 0 ? { conversationHistory } : {}),
              sharedContext: input.sharedContext,
              languageHint: input.languageHint ?? "en",
              maxUsageTokens: workerBudgetTokens,
              workerTimeoutMs,
              webResearchAlreadyDone: input.webResearchAlreadyDone,
            }),
            signal: AbortSignal.any([
              AbortSignal.timeout(workerTimeoutMs + 8_000),
              ...(input.signal ? [input.signal] : []),
            ]),
            cache: "no-store",
          });

          const payload = (await response.json().catch(() => null)) as
            | (Partial<SubAgentResult> & { actionEvents?: ActionEvent[]; tokenRequests?: string[]; quotaExhausted?: boolean; retryAfterSeconds?: number })
            | null;

          if (response.status === 429 && payload?.quotaExhausted) {
            result = {
              ok: false,
              subAgentId: task.id,
              index: task.index,
              title: task.title,
              status: "failed",
              output: "",
              usedTools: [],
              toolRuns: Array.isArray(payload.toolRuns) ? payload.toolRuns : [],
              tokensUsed: typeof payload.tokensUsed === "number" ? payload.tokensUsed : 0,
              durationMs: Date.now() - workerStart,
              error: `QUOTA_EXHAUSTED:${payload.retryAfterSeconds ?? 120}`,
            };
          } else if (response.ok && payload && typeof payload.output === "string") {
            const ok = Boolean(payload.ok) && payload.output.trim().length > 0;
            result = {
              ok,
              subAgentId: task.id,
              index: task.index,
              title: task.title,
              status: ok ? "succeeded" : "failed",
              output: payload.output,
              usedTools: Array.isArray(payload.usedTools) ? payload.usedTools : [],
              toolRuns: Array.isArray(payload.toolRuns) ? payload.toolRuns : [],
              tokensUsed: typeof payload.tokensUsed === "number" ? payload.tokensUsed : 0,
              durationMs: typeof payload.durationMs === "number" ? payload.durationMs : Date.now() - workerStart,
              ...(typeof payload.error === "string" ? { error: payload.error } : {}),
            };
            if (Array.isArray(payload.actionEvents)) childEvents = payload.actionEvents;
            if (Array.isArray(payload.tokenRequests)) {
              for (const repo of payload.tokenRequests) tokenRequestsSet.add(repo);
            }
          } else {
            result = {
              ok: false,
              subAgentId: task.id,
              index: task.index,
              title: task.title,
              status: "failed",
              output: "",
              usedTools: [],
              toolRuns: [],
              tokensUsed: 0,
              durationMs: Date.now() - workerStart,
              error: payload?.error || `Worker returned HTTP ${response.status}`,
            };
          }
        } catch (error) {
          result = {
            ok: false,
            subAgentId: task.id,
            index: task.index,
            title: task.title,
            status: "failed",
            output: "",
            usedTools: [],
            toolRuns: [],
            tokensUsed: 0,
            durationMs: Date.now() - workerStart,
            error: error instanceof Error ? error.message.slice(0, 200) : "Sub-agent network error",
          };
        }
      }

      results[index] = result;
      totalTokensUsed += result.tokensUsed;
      for (const toolName of result.usedTools) usedToolsSet.add(toolName);
      for (const ev of childEvents.slice(0, 4)) collectedEvents.push(ev);

      activeTaskTitles.delete(task.id);
      const prevAction = actionMap.get(task.id);
      if (result.ok) {
        input.progress?.done("subagent", { id: task.id, detail: task.title });
        if (prevAction) {
          const doneEvent = transitionAction(prevAction, "succeeded", {
            phase: "succeeded",
            verification: result.usedTools.length > 0 ? "result_checked" : "provider_acknowledged",
            summary: `Completed: ${task.title} (${Math.max(1, Math.round(result.durationMs / 1000))}s)`,
          });
          actionMap.set(task.id, doneEvent);
          collectedEvents.push(doneEvent);
          input.progress?.addEvent(doneEvent);
        }
      } else {
        input.progress?.fail("subagent", { id: task.id, detail: task.title });
        if (prevAction) {
          const failedEvent = transitionAction(prevAction, "failed", {
            phase: "failed",
            summary: `Failed: ${task.title}${result.error ? ` (${result.error.slice(0, 80)})` : ""}`,
          });
          actionMap.set(task.id, failedEvent);
          collectedEvents.push(failedEvent);
          input.progress?.addEvent(failedEvent);
        }
      }

      updateRunningHeadline();
      await Promise.resolve(input.onProgressFlush?.()).catch(() => {});
    }),
  );

  const finalizedResults = results.map((item, idx) =>
    item ?? {
      ok: false,
      subAgentId: tasks[idx].id,
      index: idx,
      title: tasks[idx].title,
      status: "failed" as const,
      output: "",
      usedTools: [],
      toolRuns: [],
      tokensUsed: 0,
      durationMs: 0,
      error: "Sub-agent worker did not complete.",
    },
  );

  const succeeded = finalizedResults.filter((r) => r.ok && r.output.trim().length > 0);
  const failed = finalizedResults.filter((r) => !r.ok);

  const sections = finalizedResults.map((r) => {
    if (r.ok) {
      const toolsNote = r.usedTools.length > 0 ? ` [Verified tools: ${r.usedTools.join(", ")}]` : "";
      return `### Sub-Agent ${r.index + 1}: ${r.title}${toolsNote}\n${r.output}`;
    }
    return `### Sub-Agent ${r.index + 1}: ${r.title} [FAILED]\nStatus: Did not complete (${r.error ?? "worker timeout or error"}). Do not fabricate findings for this slice.`;
  });

  const contextBlock =
    finalizedResults.length > 0
      ? [
          "===== PARALLEL MULTI-AGENT SUB-WORKER FINDINGS =====",
          `Executed ${finalizedResults.length} parallel Vercel sub-agents (${succeeded.length} succeeded, ${failed.length} failed). Synthesize the verified findings below into one cohesive, non-repetitive, authoritative answer in the user's language. If a sub-agent slice failed, acknowledge that gap honestly instead of guessing.`,
          sections.join("\n\n"),
          "===== END PARALLEL SUB-AGENT FINDINGS =====",
        ].join("\n\n")
      : "";

  return {
    runId,
    tasks,
    results: finalizedResults,
    contextBlock,
    usedTools: [...usedToolsSet],
    actionEvents: collectedEvents,
    tokenRequests: [...tokenRequestsSet],
    totalTokensUsed,
    succeededCount: succeeded.length,
    failedCount: failed.length,
  };
}
