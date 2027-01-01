import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getVercelConnection } from "@/lib/vercelClient.server";
import { disconnectVercelMcp } from "@/lib/vercelMcp.server";

export const runtime = "nodejs";

function getSupabaseAdmin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get("userId");
  if (!userId) {
    return new Response(JSON.stringify({ connected: false }), { status: 200 });
  }
  const verified = await requireVerifiedUser(req, userId);
  if (verified.response) return verified.response;

  try {
    const connection = await getVercelConnection(verified.user.id, { signal: req.signal });
    if (!connection) return Response.json({ connected: false, reason: "reauthorization_required" }, { status: 200 });
    const res = await fetch("https://api.vercel.com/login/oauth/userinfo", {
      headers: { Authorization: `Bearer ${connection.accessToken}` },
      signal: req.signal,
      cache: "no-store",
    });
    if (res.status === 401) return Response.json({ connected: false, reason: "reauthorization_required" }, { status: 200 });
    if (!res.ok) return Response.json({ connected: false, reason: res.status === 403 ? "permission_missing" : "provider_unavailable" }, { status: 200 });
    const info = await res.json().catch(() => null);
    return Response.json({ connected: true, username: typeof info?.email === "string" ? info.email : connection.username });
  } catch (error) {
    if (req.signal.aborted || (error instanceof Error && error.name === "AbortError")) return new Response(null, { status: 499 });
    return Response.json({ connected: false, reason: "provider_unavailable" }, { status: 200 });
  }
}

export async function DELETE(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get("userId");
  if (!userId) {
    return new Response(JSON.stringify({ error: "Missing userId" }), { status: 400 });
  }
  const verified = await requireVerifiedUser(req, userId);
  if (verified.response) return verified.response;
  const supabase = getSupabaseAdmin();
  await supabase.from("vercel_connections").delete().eq("user_id", verified.user.id);
  await disconnectVercelMcp(verified.user.id);
  return new Response(JSON.stringify({ success: true }), { status: 200 });
}
