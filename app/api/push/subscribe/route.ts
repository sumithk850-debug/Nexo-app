import { NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

export const runtime = "nodejs";

const MAX_ENDPOINT = 2048;
const KEY_PATTERN = /^[A-Za-z0-9_-]{10,200}$/;

function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > MAX_ENDPOINT) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

/** Saves this browser's push subscription for the signed-in user. */
export async function POST(req: Request) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const sub = body?.subscription;
  if (!isPushEndpoint(sub?.endpoint) || !KEY_PATTERN.test(String(sub?.keys?.p256dh ?? "")) || !KEY_PATTERN.test(String(sub?.keys?.auth ?? ""))) {
    return NextResponse.json({ error: "Invalid push subscription." }, { status: 400 });
  }
  const userAgent = String(req.headers.get("user-agent") ?? "").slice(0, 300);
  const { error } = await getSupabaseAdmin().from("push_subscriptions").upsert(
    {
      user_id: auth.user.id,
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      user_agent: userAgent,
      last_used_at: new Date().toISOString(),
    },
    { onConflict: "endpoint" },
  );
  if (error) return NextResponse.json({ error: "Could not save the subscription." }, { status: 500 });
  return NextResponse.json({ ok: true });
}

/** Removes this browser's subscription (the user turned notifications off). */
export async function DELETE(req: Request) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  if (!isPushEndpoint(body?.endpoint)) return NextResponse.json({ error: "Invalid endpoint." }, { status: 400 });
  await getSupabaseAdmin().from("push_subscriptions").delete().eq("user_id", auth.user.id).eq("endpoint", body.endpoint);
  return NextResponse.json({ ok: true });
}
