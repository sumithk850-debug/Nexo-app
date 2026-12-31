import { NextRequest, NextResponse } from "next/server";
import { handleRunnerStep } from "@/lib/browserAgent.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// An observation carries two pictures (clean and numbered), each up to MAX_IMAGE_BASE64_CHARS, plus the page text.
const MAX_BODY_BYTES = 1_200_000;
const HEADERS = { "Cache-Control": "no-store" };

/** Called by the browser runner. No user session: the job's one-time token is the proof. */
export async function POST(req: NextRequest) {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const declaredLength = Number(req.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Request body too large." }, { status: 413, headers: HEADERS });
  }
  const text = await req.text().catch(() => "");
  if (!text || Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) return NextResponse.json({ error: "Invalid request." }, { status: 400, headers: HEADERS });
  let body: Record<string, unknown>;
  try { body = JSON.parse(text); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400, headers: HEADERS }); }
  try {
    const result = await handleRunnerStep(body.jobId, token, body);
    return result.ok
      ? NextResponse.json(result.command, { headers: HEADERS })
      : NextResponse.json({ error: result.error }, { status: result.status, headers: HEADERS });
  } catch {
    return NextResponse.json({ error: "Could not record the step." }, { status: 503, headers: HEADERS });
  }
}
