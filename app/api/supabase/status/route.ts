import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { encryptIntegrationToken } from "@/lib/integrationToken.server";
import { getSupabaseConnection } from "@/lib/supabaseClient.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";

export const runtime = "nodejs";

function getSupabaseAdmin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

/**
 * GET  → reports whether this user has a stored Supabase connection
 *        (validates the stored token against the Management API).
 * POST → securely stores a Supabase management token for this user
 *        (no token input in the chat UI — see SupabaseConnectionCard).
 * DELETE → removes the stored connection.
 */
export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get("userId");
  if (!userId) {
    return new Response(JSON.stringify({ connected: false }), { status: 200 });
  }
  const verified = await requireVerifiedUser(req, userId);
  if (verified.response) return verified.response;

  try {
    const connection = await getSupabaseConnection(verified.user.id, { signal: req.signal });
    if (!connection) return Response.json({ connected: false, reason: "reauthorization_required" }, { status: 200 });
    const res = await fetch("https://api.supabase.com/v1/projects", {
      headers: { Authorization: `Bearer ${connection.accessToken}` },
      signal: req.signal,
      cache: "no-store",
    });
    if (res.status === 401) return Response.json({ connected: false, reason: "reauthorization_required" }, { status: 200 });
    if (!res.ok) return Response.json({ connected: false, reason: res.status === 403 ? "permission_missing" : "provider_unavailable" }, { status: 200 });
    const projects = await res.json().catch(() => []);
    const username = connection.username ?? (Array.isArray(projects) && typeof projects[0]?.name === "string" ? projects[0].name : null);
    return Response.json({ connected: true, username });
  } catch (error) {
    if (req.signal.aborted || (error instanceof Error && error.name === "AbortError")) return new Response(null, { status: 499 });
    return Response.json({ connected: false, reason: "provider_unavailable" }, { status: 200 });
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const userId = body?.userId;
  const token = body?.token?.trim();

  if (!userId || !token) {
    return new Response(JSON.stringify({ error: "Missing userId or token" }), { status: 400 });
  }
  const verified = await requireVerifiedUser(req, userId);
  if (verified.response) return verified.response;

  // Validate before storing: a 200 on /v1/projects proves the token works.
  let username: string | null = null;
  try {
    const res = await fetch("https://api.supabase.com/v1/projects", {
      headers: { Authorization: `Bearer ${token}` },
      signal: req.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return new Response(
        JSON.stringify({ error: "This token was rejected by the Supabase Management API." }),
        { status: 401 }
      );
    }
    const projects = (await res.json()) as Array<{ id: string; name?: string }> | undefined;
    username = projects?.[0]?.name ?? null;
  } catch (error) {
    if (req.signal.aborted || (error instanceof Error && error.name === "AbortError")) return new Response(null, { status: 499 });
    return new Response(JSON.stringify({ error: "Could not verify this token." }), { status: 502 });
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("supabase_connections")
    .upsert(
      {
        user_id: verified.user.id,
        supabase_username: username,
        access_token: encryptIntegrationToken(token),
        refresh_token: null,
        access_token_expires_at: null,
        token_type: "Bearer",
        token_scopes: null,
        refresh_lease_id: null,
        refresh_lease_until: null,
        connected_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );

  if (error) {
    console.error("[supabase-status] Failed to store connection:", error.message);
    return new Response(JSON.stringify({ error: "Could not store the connection." }), { status: 500 });
  }

  return new Response(JSON.stringify({ success: true, username }), { status: 200 });
}

export async function DELETE(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get("userId");
  if (!userId) {
    return new Response(JSON.stringify({ error: "Missing userId" }), { status: 400 });
  }
  const verified = await requireVerifiedUser(req, userId);
  if (verified.response) return verified.response;
  const supabase = getSupabaseAdmin();
  await supabase.from("supabase_connections").delete().eq("user_id", verified.user.id);
  return new Response(JSON.stringify({ success: true }), { status: 200 });
}
