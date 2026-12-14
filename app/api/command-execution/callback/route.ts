import { NextRequest, NextResponse } from "next/server";
import { applyRunnerEvents } from "@/lib/commandCallback.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A picture event is sent alone and can carry up to ~460 KB of base64; ordinary log batches stay far smaller.
const MAX_BODY_BYTES = 700_000;

/**
 * Receives live output from a KYVORIX runner. There is no user session here: the GitHub runner
 * authenticates with the one-time token that was created for exactly this job.
 */
export async function POST(req: NextRequest) {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const length = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return NextResponse.json({ error: "Payload too large." }, { status: 413 });

  let text: string;
  try { text = await req.text(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  if (text.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Payload too large." }, { status: 413 });
  let body: { jobId?: unknown; events?: unknown };
  try { body = JSON.parse(text); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }

  const result = await applyRunnerEvents({ jobId: body.jobId, token, events: body.events });
  return result.ok
    ? NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } })
    : NextResponse.json({ error: result.error }, { status: result.status, headers: { "Cache-Control": "no-store" } });
}
