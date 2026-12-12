// KYVORIX AI — AI SDK 7.1 adapter (Revision 3, phases 1-3).
// The SDK runs the model/tool loop; KYVORIX stays the authority: every tool call the SDK makes goes through
// runGuardedNativeTool (availability, schema validation, size bound, sanitising, evidence check), the same path the chat
// loop uses. Free-tier only: OpenRouter via the OpenAI-compatible provider, no gateway key, no paid fallback.

import { generateText, stepCountIs, APICallError, type ToolSet } from "ai";
import { bridgeToSdkTools } from "@/lib/sdkToolBridge";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { getMissionToolDefinitions, runGuardedNativeTool, type GuardedToolOutcome, type NativeToolDefinition } from "@/lib/nativeTools.server";

export interface SdkToolRun {
  toolCallId: string;
  name: string;
  argsHash: string;
  args: Record<string, unknown>;
  status: GuardedToolOutcome["status"];
  failed: boolean;
  summary: string;
  durationMs: number;
}

/** The provider said "slow down / quota used up": the mission must pause and resume later, not fail. */
export class ProviderQuotaError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super("The AI provider quota is exhausted for now.");
    this.name = "ProviderQuotaError";
  }
}

export function buildSdkTools(
  definitions: NativeToolDefinition[],
  context: { userId: string; userMessage: string; signal?: AbortSignal },
  onRun: (run: SdkToolRun) => void,
): ToolSet {
  const byName = new Map(definitions.map((definition) => [definition.name, definition] as const));
  const allowed = new Set(byName.keys());
  return bridgeToSdkTools(definitions, async (call) => {
    const outcome = await runGuardedNativeTool(call.name, call.input, true, {
      userId: context.userId, allowed, definitions: byName, userMessage: context.userMessage,
      signal: call.signal ?? context.signal, maxResultChars: 9_000,
    });
    onRun({
      toolCallId: call.toolCallId, name: outcome.name, argsHash: outcome.argsHash, args: outcome.args,
      status: outcome.status, failed: outcome.failed, summary: outcome.summary, durationMs: outcome.durationMs,
    });
    return outcome.result;
  });
}

export interface MissionToolStepInput {
  apiKey: string;
  modelId: string;
  system: string;
  prompt: string;
  userId: string;
  maxSteps?: number;
  totalMs?: number;
  signal?: AbortSignal;
}

export interface MissionToolStepResult {
  text: string;
  runs: SdkToolRun[];
  steps: number;
  usage: { inputTokens?: number; outputTokens?: number };
}

/**
 * One bounded mission step with real read-only tools: at most `maxSteps` model rounds, calls inside a round run
 * sequentially (no surprise parallel provider traffic on the free tier), and the whole step has a hard time budget.
 */
export async function runMissionToolStep(input: MissionToolStepInput): Promise<MissionToolStepResult> {
  const definitions = await getMissionToolDefinitions(input.userId);
  const runs: SdkToolRun[] = [];
  const provider = createOpenAICompatible({
    name: "openrouter",
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: input.apiKey,
    headers: { "HTTP-Referer": "https://nexo-app-delta.vercel.app", "X-Title": "KYVORIX AI" },
  });
  const tools = buildSdkTools(definitions, { userId: input.userId, userMessage: input.prompt, signal: input.signal }, (run) => runs.push(run));
  try {
    const result = await generateText({
      model: provider.chatModel(input.modelId),
      system: input.system,
      prompt: input.prompt,
      tools: definitions.length > 0 ? tools : undefined,
      stopWhen: stepCountIs(Math.max(1, Math.min(input.maxSteps ?? 4, 5))),
      toolCallConcurrency: 1,
      maxRetries: 0,
      temperature: 0.2,
      maxOutputTokens: 1800,
      timeout: { totalMs: input.totalMs ?? 40_000, stepMs: 20_000 },
      abortSignal: input.signal,
    });
    return {
      text: result.text.trim(),
      runs,
      steps: result.steps.length,
      usage: { inputTokens: result.usage?.inputTokens, outputTokens: result.usage?.outputTokens },
    };
  } catch (error) {
    if (APICallError.isInstance(error) && (error.statusCode === 429 || /rate.?limit|quota/i.test(error.message))) {
      const header = error.responseHeaders?.["retry-after"];
      const seconds = Number(header);
      throw new ProviderQuotaError(Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3_600) : 120);
    }
    throw error;
  }
}
