import { NextRequest } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { watchBrowserSession } from "@/lib/browserAgent.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FINISHED = new Set(["done", "failed", "cancelled"]);
const STREAM_MS = 50_000;
const TICK_MS = 350;
const TOUCH_VIEWED_MS = 5_000;
const KEEPALIVE_MS = 10_000;

/**
 * Live Server-Sent Events stream for one browser run.
 * Pushes session updates (status, steps, URL, cursor, frameSeq, interactive boxes) immediately on change,
 * eliminating redundant 900ms HTTP polling while respecting Vercel's serverless duration limit.
 */
export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!UUID.test(id)) {
    return new Response(JSON.stringify({ error: "A valid task ID is required." }), {
      status: 400,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }

  const encoder = new TextEncoder();
  const userId = auth.user.id;
  const signal = req.signal;

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          return true;
        } catch {
          return false;
        }
      };
      const ping = () => {
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
          return true;
        } catch {
          return false;
        }
      };

      const started = Date.now();
      let lastSignature = "";
      let lastTouch = 0;
      let lastPing = started;
      let misses = 0;

      try {
        while (!signal.aborted && Date.now() - started < STREAM_MS) {
          const now = Date.now();
          const touchViewed = now - lastTouch >= TOUCH_VIEWED_MS;
          const session = await watchBrowserSession(userId, id, { touchViewed }).catch(() => null);
          if (touchViewed && session) lastTouch = now;

          if (!session) {
            misses += 1;
            if (misses >= 10) {
              send("end", { reason: "not_found" });
              break;
            }
          } else {
            misses = 0;
            const signature = JSON.stringify([
              session.status,
              session.frameSeq,
              session.url,
              session.control,
              session.paused,
              session.pendingKind,
              session.pending,
              session.answer,
              session.steps,
              session.cursor,
              session.plan,
            ]);
            if (signature !== lastSignature) {
              lastSignature = signature;
              if (!send("session", { session })) break;
              lastPing = now;
            } else if (now - lastPing >= KEEPALIVE_MS) {
              if (!ping()) break;
              lastPing = now;
            }
            if (FINISHED.has(session.status)) {
              send("end", { reason: session.status });
              break;
            }
          }

          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, TICK_MS);
            if (signal.aborted) {
              clearTimeout(timer);
              resolve();
            } else {
              signal.addEventListener("abort", () => {
                clearTimeout(timer);
                resolve();
              }, { once: true });
            }
          });
        }
      } finally {
        try { controller.close(); } catch { /* already closed */ }
      }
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
}
