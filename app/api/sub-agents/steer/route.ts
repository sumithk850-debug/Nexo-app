import { NextRequest, NextResponse } from "next/server";
import { enqueueSubAgentControl, type SubAgentControlAction } from "@/lib/subAgentControl.server";
import { getBearerToken, requireVerifiedUser } from "@/lib/requestAuth.server";
import { isValidSessionId } from "@/lib/sessionValidation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let userId: string | undefined;
  if (getBearerToken(req)) {
    const auth = await requireVerifiedUser(req);
    if (auth.response) return auth.response;
    userId = auth.user.id;
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid steering payload." }, { status: 400 });
  }

  const runId = typeof body?.runId === "string" ? body.runId.trim().slice(0, 80) : "";
  const subAgentId = typeof body?.subAgentId === "string" ? body.subAgentId.trim().slice(0, 80) : "";
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
  const rawAction = body?.action;
  const action: SubAgentControlAction | null =
    rawAction === "steer" || rawAction === "skip" || rawAction === "reprioritize" ? rawAction : null;
  const instruction = typeof body?.instruction === "string" ? body.instruction.replace(/\u0000/g, "").trim().slice(0, 1500) : "";

  if (!runId || !subAgentId || !action) {
    return NextResponse.json({ error: "runId, subAgentId, and a valid action are required." }, { status: 400 });
  }
  if (!userId && !isValidSessionId(sessionId)) {
    return NextResponse.json({ error: "Valid sessionId or authentication is required." }, { status: 401 });
  }
  if (action === "steer" && !instruction) {
    return NextResponse.json({ error: "Steering instruction cannot be empty." }, { status: 400 });
  }

  const directive = await enqueueSubAgentControl({
    runId,
    sessionId: sessionId || (userId ? `user:${userId}` : "anonymous"),
    userId,
    subAgentId,
    action,
    instruction,
  });

  if (!directive) {
    return NextResponse.json({ error: "Could not enqueue sub-agent control directive." }, { status: 400 });
  }

  return NextResponse.json(
    { ok: true, directive },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
