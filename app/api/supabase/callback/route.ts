import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { encryptIntegrationToken } from "@/lib/integrationToken.server";
import { verifyOAuthState } from "@/lib/oauthState.server";
import { getPublicSiteUrl } from "@/lib/siteUrl.server";

export const runtime = "nodejs";

function getSupabaseAdmin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

// Never leak environment values or provider payloads to the browser: the OAuth
// callback only reports a short, safe reason and sends the user back to the app.
function backToApp(req: NextRequest, params: Record<string, string>) {
  const url = new URL("/", getPublicSiteUrl());
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return NextResponse.redirect(url.toString());
}

export async function GET(req: NextRequest) {
  const appUrl = new URL(getPublicSiteUrl());
  const providerError = req.nextUrl.searchParams.get("error");
  const code = req.nextUrl.searchParams.get("code");
  const userId = verifyOAuthState(req.nextUrl.searchParams.get("state"), "supabase");

  if (providerError) return backToApp(req, { supabase: "error", reason: "provider_denied" });
  if (req.nextUrl.origin !== appUrl.origin) return backToApp(req, { supabase: "error", reason: "redirect_mismatch" });
  if (!code || !userId) {
    return backToApp(req, { supabase: "error", reason: "invalid_state" });
  }

  if (!process.env.SUPABASE_OAUTH_CLIENT_ID || !process.env.SUPABASE_OAUTH_CLIENT_SECRET) {
    console.error("[supabase-callback] OAuth app credentials are not configured");
    return backToApp(req, { supabase: "error", reason: "not_configured" });
  }

  try {
    const redirectUri = new URL("/api/supabase/callback", appUrl.origin).toString();
    // Exchange the authorization code for access + refresh tokens.
    const tokenRes = await fetch("https://api.supabase.com/v1/oauth/token", {
      method: "POST",
      signal: req.signal,
      cache: "no-store",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        Authorization: `Basic ${Buffer.from(
          `${process.env.SUPABASE_OAUTH_CLIENT_ID}:${process.env.SUPABASE_OAUTH_CLIENT_SECRET}`
        ).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
      }).toString(),
    });

    const tokenData = await tokenRes.json().catch(() => null);
    const accessToken = typeof tokenData?.access_token === "string" ? tokenData.access_token : null;
    const refreshToken = typeof tokenData?.refresh_token === "string" ? tokenData.refresh_token : null;
    if (!tokenRes.ok || !accessToken || !refreshToken) {
      console.error("[supabase-callback] Token exchange rejected", { status: tokenRes.status });
      return backToApp(req, { supabase: "error", reason: refreshToken ? "token_exchange_failed" : "refresh_token_missing" });
    }

    // Identify the connected Supabase account (Management API /v1/organizations).
    const profileController = new AbortController();
    const profileTimeout = setTimeout(() => profileController.abort(), 8_000);
    let orgRes: Response;
    try {
      orgRes = await fetch("https://api.supabase.com/v1/organizations", {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: profileController.signal,
        cache: "no-store",
      });
    } catch {
      orgRes = new Response(null, { status: 502 });
    } finally { clearTimeout(profileTimeout); }
    const orgs = orgRes.ok ? (await orgRes.json().catch(() => [])) : [];
    const username = Array.isArray(orgs) && orgs.length > 0 ? orgs[0]?.name ?? null : null;
    const userIdent = username ?? "unknown";

    const supabase = getSupabaseAdmin();
    const expiresIn = Number(tokenData?.expires_in);
    const { error: saveError } = await supabase.from("supabase_connections").upsert({
      user_id: userId,
      supabase_username: username,
      access_token: encryptIntegrationToken(accessToken),
      refresh_token: encryptIntegrationToken(refreshToken),
      access_token_expires_at: Number.isFinite(expiresIn) && expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000).toISOString() : null,
      token_type: typeof tokenData?.token_type === "string" ? tokenData.token_type : "Bearer",
      token_scopes: typeof tokenData?.scope === "string" ? tokenData.scope : null,
      refresh_lease_id: null,
      refresh_lease_until: null,
      connected_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    if (saveError) {
      console.error("[supabase-callback] Connection save failed", { code: saveError.code });
      return backToApp(req, { supabase: "error", reason: "save_failed" });
    }

    return backToApp(req, { supabase: "connected", user: userIdent });
  } catch (err) {
    if (req.signal.aborted || (err instanceof Error && err.name === "AbortError")) return backToApp(req, { supabase: "error", reason: "cancelled" });
    console.error("[supabase-callback] Unexpected error:", err instanceof Error ? err.name : "unknown");
    return backToApp(req, { supabase: "error", reason: "unexpected" });
  }
}
