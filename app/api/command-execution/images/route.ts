import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { listJobImages, loadJobImage } from "@/lib/commandImages.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Screenshots of one of the signed-in user's command runs.
 *   ?id=<job>        list of pictures (no pixel data)
 *   ?id=<job>&n=<k>  the picture itself
 * The picture is served with its validated type, no sniffing and a sandboxing CSP, and only to its owner.
 */
export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!UUID.test(id)) return json({ error: "A valid command task ID is required." }, 400);
  const admin = getSupabaseAdmin();

  const rawN = req.nextUrl.searchParams.get("n");
  if (rawN === null) {
    return json({ images: await listJobImages(admin, auth.user.id, id) });
  }
  if (!/^[0-5]$/.test(rawN)) return json({ error: "A valid picture number is required." }, 400);
  const image = await loadJobImage(admin, auth.user.id, id, Number(rawN));
  if (!image) return json({ error: "Picture not found." }, 404);
  const bytes = Buffer.from(image.data, "base64");
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": image.mime,
      "Content-Length": String(bytes.length),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "inline",
    },
  });
}
