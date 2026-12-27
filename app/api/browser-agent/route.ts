import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { decideBrowserAction, readBrowserFrame, readBrowserSession } from "@/lib/browserAgent.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** ?id=<job> the session; ?id=<job>&frame=1 the newest picture. Owner only. */
export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!UUID.test(id)) return json({ error: "A valid task ID is required." }, 400);
  if (req.nextUrl.searchParams.get("frame") === "1") {
    const frame = await readBrowserFrame(auth.user.id, id);
    if (!frame) return json({ error: "No picture yet." }, 404);
    return new Response(new Uint8Array(Buffer.from(frame, "base64")), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" },
    });
  }
  const session = await readBrowserSession(auth.user.id, id);
  return session ? json({ session }) : json({ error: "No browser session." }, 404);
}

export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const body = await req.json().catch(() => null) as { id?: unknown; decision?: unknown } | null;
  if (!body || typeof body.id !== "string" || !UUID.test(body.id) || (body.decision !== "approve" && body.decision !== "deny")) {
    return json({ error: "Invalid request." }, 400);
  }
  return (await decideBrowserAction(auth.user.id, body.id, body.decision === "approve"))
    ? json({ ok: true })
    : json({ error: "Nothing is waiting for your reply." }, 409);
}
