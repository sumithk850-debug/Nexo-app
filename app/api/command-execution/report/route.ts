import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { commandReport } from "@/lib/commandReport.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** POST {id, lang}: the AI's summary of one of the caller's finished command runs. */
export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const body = await req.json().catch(() => null) as { id?: unknown; lang?: unknown } | null;
  if (typeof body?.id !== "string") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const report = await commandReport(auth.user.id, body.id, body.lang === "si" ? "si" : "en").catch(() => null);
  return NextResponse.json({ report }, { headers: { "Cache-Control": "no-store" } });
}
