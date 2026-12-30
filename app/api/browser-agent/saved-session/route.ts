import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { deleteSavedLoginState, listSavedLoginOrigins } from "@/lib/browserSavedSessions.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const result = await listSavedLoginOrigins(auth.user.id);
  return NextResponse.json(result, { headers: HEADERS });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const origin = req.nextUrl.searchParams.get("origin") ?? "";
  const ok = await deleteSavedLoginState(auth.user.id, origin);
  return ok
    ? NextResponse.json({ ok: true }, { headers: HEADERS })
    : NextResponse.json({ error: "Could not clear saved login." }, { status: 400, headers: HEADERS });
}
