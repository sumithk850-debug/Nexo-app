import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { decideIntent } from "@/lib/intentRouter.server";
import { DEFAULT_INTENT_DECISION, INTENT_ROUTER_MAX_INPUT_CHARS, type IntentMode } from "@/lib/intentRouter";

export const runtime = "nodejs";
export const maxDuration = 20;

const MODES: readonly IntentMode[] = ["chat", "coder", "research", "mission"];

// Model-based routing for one message. The model, not a word list, decides whether the message is an
// spreadsheet request, a browser request, a chat request needing tools/web images, or something that needs parallel workers.
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const userId = typeof body?.userId === "string" ? body.userId : "";
    const text = typeof body?.text === "string" ? body.text.trim().slice(0, INTENT_ROUTER_MAX_INPUT_CHARS) : "";
    if (!userId || !text) return NextResponse.json({ ...DEFAULT_INTENT_DECISION });
    const verified = await requireVerifiedUser(request, userId);
    if (verified.response) return verified.response;
    const mode = MODES.includes(body?.mode) ? (body.mode as IntentMode) : "chat";
    const previousReply = typeof body?.previousReply === "string" ? body.previousReply.slice(-600) : "";
    const decision = await decideIntent({ text, mode, previousReply, signal: request.signal });
    return NextResponse.json(decision, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ...DEFAULT_INTENT_DECISION });
  }
}
