import { NextRequest } from "next/server";
import type { ActionEvent } from "@/lib/actionEngine";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { PROVIDER_CONFIG, type ProviderConfig } from "@/lib/providers.server";
import { runNativeToolLoop, type NativeToolMessage } from "@/lib/nativeTools.server";
import { signNativeToolContext } from "@/lib/nativeToolSignature.server";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const userId = typeof body.userId === "string" ? body.userId : "";
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 4_000) : "";
    const modelId = typeof body.modelId === "string" ? body.modelId : "";
    if (!userId || !query) {
      return Response.json({ error: "A signed-in user and query are required." }, { status: 400 });
    }

    const verified = await requireVerifiedUser(request, userId);
    if (verified.response) return verified.response;

    // Craft V5 runs on the Brainex 10.8 route in chat, so its tool preparation must use the same engine and limits.
    const coderModel = typeof body.coderModel === "string" ? body.coderModel : "";
    const capabilityModelId = modelId === "craft-v3" && /^craft-v[345](?:-lite)?$/.test(coderModel) ? coderModel : modelId;
    const routeModelId = capabilityModelId === "craft-v5" ? "brainex-10.8" : modelId;
    const config = (PROVIDER_CONFIG as Record<string, ProviderConfig | undefined>)[routeModelId];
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
          .map((item: { role: "user" | "assistant"; content: string }) => ({ role: item.role, content: item.content }))
      : [];
    const messages: NativeToolMessage[] = history.length > 0 ? history : [{ role: "user", content: query }];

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
            provider: config.provider,
            model: config.model,
            capabilityModelId,
            fallbackModels: config.fallbackModels,
            systemPrompt: config.systemPrompt,
            messages,
            userId: verified.user.id,
            githubEnabled: Boolean(body.githubEnabled),
            openRouterApiKey: process.env.OPENROUTER_API_KEY,
            geminiApiKey: process.env.GEMINI_API_KEY,
            groqApiKey: process.env.GROQ_API_KEY,
                  webResearchAlreadyDone: Boolean(body.webResearchAlreadyDone),
            onActionEvent: (event: ActionEvent) => send({ type: "action", event }),
            onTaskSummary: (summary: string) => send({ type: "task-summary", summary }),
            signal: abortController.signal,
          });
          send({ type: "result", token: signNativeToolContext({ userId: verified.user.id, query, result }) });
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
