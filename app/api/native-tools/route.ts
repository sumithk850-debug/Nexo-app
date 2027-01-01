import { NextRequest } from "next/server";
import type { ActionEvent } from "@/lib/actionEngine";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { EPHEMERAL_TOKEN_REQUEST_HEADER, ephemeralKinds, ephemeralTokenPrompt, parseEphemeralTokens, stripSecretTokens } from "@/lib/ephemeralTokens";
import { PROVIDER_CONFIG, INTELLIGENCE_MODE_PROVIDER_CONFIG, CRAFT_V5_PROVIDER_CONFIG, CODER_PROMPT_OVERRIDES, type ProviderConfig } from "@/lib/providers.server";
import { runNativeToolLoop, type NativeToolMessage } from "@/lib/nativeTools.server";
import { signNativeToolContext, verifyNativeToolContext, SIGNED_CONTEXT_MAX_CHARS } from "@/lib/nativeToolSignature.server";
import { canContinueTask, mergeTaskContext, TASK_MAX_SEGMENTS } from "@/lib/taskContinuation";
import { trimActionEvents } from "@/lib/toolCallDisplay";
import { isValidSessionId } from "@/lib/sessionValidation";
import { FREE_DAILY_TOKEN_LIMIT, type IntelligenceMode } from "@/lib/unifiedUsage.server";
import { getMaxDailyTokenLimit } from "@/lib/intelligenceQuota";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const userId = typeof body.userId === "string" ? body.userId : "";
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 4_000) : "";
    const modelId = typeof body.modelId === "string" ? body.modelId : "";
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    if (!userId || !query || !isValidSessionId(sessionId)) {
      return Response.json({ error: "A signed-in user and query are required." }, { status: 400 });
    }

    const verified = await requireVerifiedUser(request, userId);
    if (verified.response) return verified.response;

    const isCoderMode = body.isCoderMode === true;
    const isLightMode = !isCoderMode && modelId === "velox-2.0";
    const verifiedPlan = String(verified.user.app_metadata?.plan ?? verified.user.app_metadata?.subscription_tier ?? "").toLowerCase();
    const intelligenceMode: IntelligenceMode =
      modelId === "nexio-1.1" ? "low" :
      modelId === "velox-2.0" ? "light" :
      modelId === "spadec-3.5" || modelId === "galex-4.0" ? "medium" : "max";
    if (!isCoderMode && intelligenceMode === "max" && !["pro", "ultra"].includes(verifiedPlan)) {
      return Response.json({ error: "max_mode_locked", message: "Max mode is available on Pro and Ultra plans." }, { status: 403 });
    }

    // Craft V5 runs on its own internal engine route in chat, so tool preparation must use the same engine.
    const coderModel = typeof body.coderModel === "string" ? body.coderModel : "";
    const capabilityModelId = modelId === "craft-v3" && /^craft-v[345](?:-lite)?$/.test(coderModel) ? coderModel : modelId;
    const providerRegistry = isCoderMode ? PROVIDER_CONFIG : INTELLIGENCE_MODE_PROVIDER_CONFIG;
    const config: ProviderConfig | undefined = capabilityModelId === "craft-v5"
      ? CRAFT_V5_PROVIDER_CONFIG
      : (providerRegistry as Record<string, ProviderConfig | undefined>)[modelId];
    if (!config) {
      return Response.json({ error: "Tool preparation is not available for this model." }, { status: 400 });
    }

    const history: NativeToolMessage[] = Array.isArray(body.messages)
      ? body.messages
          .filter((item: unknown): item is { role: string; content: string } =>
            typeof item === "object" && item !== null &&
            ((item as { role?: unknown }).role === "user" || (item as { role?: unknown }).role === "assistant") &&
            typeof (item as { content?: unknown }).content === "string")
          .slice(-10)
          .map((item: { role: "user" | "assistant"; content: string }) => ({ role: item.role, content: stripSecretTokens(item.content) }))
      : [];
    const messages: NativeToolMessage[] = history.length > 0 ? history : [{ role: "user", content: stripSecretTokens(query) }];
    // A pasted token travels only in this header; it is never part of the conversation text.
    const ephemeralTokens = parseEphemeralTokens(request.headers.get(EPHEMERAL_TOKEN_REQUEST_HEADER));

    // Only a result this server signed for the same user and question can be continued.
    const previous = body.resumeToken ? verifyNativeToolContext(body.resumeToken, verified.user.id, query) : null;
    const segment = previous ? (previous.segment ?? 0) + 1 : 0;
    if (body.resumeToken && (!previous?.unfinishedPlan?.length || segment >= TASK_MAX_SEGMENTS)) {
      return Response.json({ error: "This task cannot be continued." }, { status: 400 });
    }

    const abortController = new AbortController();
    const abortFromRequest = () => abortController.abort();
    if (request.signal.aborted) abortController.abort();
    else request.signal.addEventListener("abort", abortFromRequest, { once: true });

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let streamClosed = false;
        const send = (payload: Record<string, unknown>) => {
          if (streamClosed || abortController.signal.aborted) return;
          try { controller.enqueue(encoder.encode("data: " + JSON.stringify(payload) + "\n\n")); }
          catch { streamClosed = true; abortController.abort(); }
        };
        try {
          const result = await runNativeToolLoop({
            ephemeralTokens,
            provider: config.provider,
            model: config.model,
            capabilityModelId,
            fallbackModels: config.fallbackModels,
            vaayaFallbackModels: config.vaayaFallbackModels,
            geminiFallbackModels: config.geminiFallbackModels,
            groqFallbackModels: config.groqFallbackModels,
            systemPrompt: ((isCoderMode && capabilityModelId in CODER_PROMPT_OVERRIDES ? CODER_PROMPT_OVERRIDES[capabilityModelId as keyof typeof CODER_PROMPT_OVERRIDES] : undefined) ?? config.systemPrompt) + ephemeralTokenPrompt(ephemeralKinds(ephemeralTokens)),
            messages,
            userId: verified.user.id,
            githubEnabled: Boolean(body.githubEnabled),
            usageMode: isCoderMode ? undefined : intelligenceMode,
            usageMultiplier: isLightMode ? 1.5 : 1,
            sessionId,
            dailyTokenLimit: intelligenceMode === "max" ? getMaxDailyTokenLimit(verifiedPlan) : FREE_DAILY_TOKEN_LIMIT,
            reasoningEffort: isCoderMode ? "high" : intelligenceMode === "low" ? "low" : intelligenceMode === "medium" || intelligenceMode === "light" ? "medium" : "high",
            maxCompletionTokens: isCoderMode ? 1200 : isLightMode ? 2048 : intelligenceMode === "low" ? 600 : intelligenceMode === "medium" ? 1200 : 2000,
            coderEngineApiKey: process.env.CODER_ENGINE_API_KEY,
            vaayaApiKey: process.env.VAAYA_API_KEY,
            openRouterApiKey: process.env.OPENROUTER_API_KEY,
            geminiApiKey: process.env.GEMINI_API_KEY,
            groqApiKey: process.env.GROQ_API_KEY,
                  webResearchAlreadyDone: Boolean(body.webResearchAlreadyDone),
            domains: Array.isArray(body.intentDomains) ? body.intentDomains.filter((value: unknown): value is string => typeof value === "string") : undefined,
            resume: previous?.unfinishedPlan ? { segment, plan: previous.unfinishedPlan, contextBlock: previous.contextBlock } : undefined,
            onActionEvent: (event: ActionEvent) => send({ type: "action", event }),
            onTaskSummary: (summary: string) => send({ type: "task-summary", summary }),
            signal: abortController.signal,
          });
          const combined = previous ? {
            ...result,
            contextBlock: mergeTaskContext(previous, result, SIGNED_CONTEXT_MAX_CHARS),
            usedTools: [...new Set([...previous.usedTools, ...result.usedTools])],
            githubActivities: [...(previous.githubActivities ?? []), ...(result.githubActivities ?? [])].slice(-8),
            actionEvents: trimActionEvents([...(previous.actionEvents ?? []), ...(result.actionEvents ?? [])], 24),
            tokenRequests: [...(previous.tokenRequests ?? []), ...(result.tokenRequests ?? [])],
          } : result;
          send({ type: "result", token: signNativeToolContext({ userId: verified.user.id, query, result: combined, segment }), continueTask: canContinueTask(combined.unfinishedPlan, segment) });
        } catch (error) {
          if (!abortController.signal.aborted) {
            console.error("[native-tools] Tool preparation failed:", error instanceof Error ? error.name : "unknown error");
            send({ type: "error", message: "Tool preparation could not be completed." });
          }
        } finally {
          streamClosed = true;
          request.signal.removeEventListener("abort", abortFromRequest);
          try { controller.close(); } catch { /* The client may already have cancelled the stream. */ }
        }
      },
      cancel() {
        abortController.abort();
        request.signal.removeEventListener("abort", abortFromRequest);
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch {
    return Response.json({ error: "Tool request could not be prepared." }, { status: 500 });
  }
}
