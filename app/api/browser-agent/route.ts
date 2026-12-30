import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { BROWSER_CONTROLS, controlBrowser, readBrowserFrame, watchBrowserSession, type BrowserControl } from "@/lib/browserAgent.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** ?id=<job> the session; &frame=1 the newest picture; &shot=<n> the picture kept after a step. Owner only. */
export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!UUID.test(id)) return json({ error: "A valid task ID is required." }, 400);
  const shot = Number(req.nextUrl.searchParams.get("shot"));
  if (req.nextUrl.searchParams.get("frame") === "1" || shot > 0) {
    const frame = await readBrowserFrame(auth.user.id, id, shot > 0 ? Math.floor(shot) : undefined);
    if (!frame) return json({ error: "No picture yet." }, 404);
    const cacheControl = shot > 0 ? "private, max-age=3600, immutable" : "no-store";
    return new Response(new Uint8Array(Buffer.from(frame.data, "base64")), {
      headers: { "Content-Type": frame.mime, "Cache-Control": cacheControl, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" },
    });
  }
  const session = await watchBrowserSession(auth.user.id, id);
  return session ? json({ session }) : json({ error: "No browser session." }, 404);
}

export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const body = await req.json().catch(() => null) as { id?: unknown; action?: unknown; decision?: unknown; input?: unknown } | null;
  // "decision" is what an app page loaded before this version sends.
  const action = (body?.action ?? body?.decision) as BrowserControl;
  if (!body || typeof body.id !== "string" || !UUID.test(body.id) || !BROWSER_CONTROLS.includes(action)) {
    return json({ error: "Invalid request." }, 400);
  }
  return (await controlBrowser(auth.user.id, body.id, action, body.input))
    ? json({ ok: true })
    : json({ error: "That is not possible right now." }, 409);
}
