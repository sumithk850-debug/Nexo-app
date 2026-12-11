import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { encryptIntegrationToken } from "@/lib/integrationToken.server";
import { verifyOAuthState } from "@/lib/oauthState.server";
import { vercelPkceCookieOptions, VERCEL_PKCE_COOKIE } from "@/lib/vercelOAuth.server";
import { getPublicSiteUrl } from "@/lib/siteUrl.server";

export const runtime = "nodejs";

function getSupabaseAdmin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

// Never leak environment values or provider payloads to the browser: the OAuth
// callback only reports a short, safe reason and sends the user back to the app.
function backToApp(req: NextRequest, params: Record<string, string>) {
  const appUrl = new URL(getPublicSiteUrl());
  const url = new URL("/", appUrl.origin);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  const response = NextResponse.redirect(url.toString());
  response.cookies.set(VERCEL_PKCE_COOKIE, "", {
    ...vercelPkceCookieOptions(appUrl.protocol === "https:"),
    maxAge: 0,
  });
  return response;
}

export async function GET(req: NextRequest) {
  const appUrl = new URL(getPublicSiteUrl());
  const providerError = req.nextUrl.searchParams.get("error");
  const code = req.nextUrl.searchParams.get("code");
  const userId = verifyOAuthState(req.nextUrl.searchParams.get("state"), "vercel");
  const codeVerifier = req.cookies.get(VERCEL_PKCE_COOKIE)?.value;

  if (providerError) return backToApp(req, { vercel: "error", reason: "provider_denied" });
  if (req.nextUrl.origin !== appUrl.origin) return backToApp(req, { vercel: "error", reason: "redirect_mismatch" });
  if (!code || !userId) {
    return backToApp(req, { vercel: "error", reason: "invalid_state" });
  }
  if (!codeVerifier) {
    return backToApp(req, { vercel: "error", reason: "missing_pkce_verifier" });
  }

  if (!process.env.VERCEL_CLIENT_ID || !process.env.VERCEL_CLIENT_SECRET) {
    console.error("[vercel-callback] OAuth app credentials are not configured");
    return backToApp(req, { vercel: "error", reason: "not_configured" });
  }

  try {
    const redirectUri = new URL("/api/vercel/callback", appUrl.origin).toString();
    const tokenRes = await fetch("https://api.vercel.com/login/oauth/token", {
      method: "POST",
      signal: req.signal,
      cache: "no-store",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: process.env.VERCEL_CLIENT_ID,
        client_secret: process.env.VERCEL_CLIENT_SECRET,
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
      }).toString(),
    });

    const tokenData = await tokenRes.json().catch(() => null);
    const accessToken = typeof tokenData?.access_token === "string" ? tokenData.access_token : null;
    const refreshToken = typeof tokenData?.refresh_token === "string" ? tokenData.refresh_token : null;
    if (!tokenRes.ok || !accessToken || !refreshToken) {
      console.error("[vercel-callback] Token exchange rejected", { status: tokenRes.status });
      return backToApp(req, { vercel: "error", reason: refreshToken ? "token_exchange_failed" : "refresh_token_missing" });
    }

    const profileController = new AbortController();
    const profileTimeout = setTimeout(() => profileController.abort(), 8_000);
    let userRes: Response;
    try {
      userRes = await fetch("https://api.vercel.com/login/oauth/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: profileController.signal,
        cache: "no-store",
      });
    } catch {
      userRes = new Response(null, { status: 502 });
    } finally { clearTimeout(profileTimeout); }
    const vercelUser = userRes.ok ? await userRes.json().catch(() => null) : null;
    const email = vercelUser?.email ?? null;
    const userIdent = vercelUser?.preferred_username ?? email?.split("@")?.[0] ?? "connected account";

    const supabase = getSupabaseAdmin();
    const expiresIn = Number(tokenData?.expires_in);
    const { error: saveError } = await supabase.from("vercel_connections").upsert({
      user_id: userId,
      vercel_username: email,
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
      console.error("[vercel-callback] Connection save failed", { code: saveError.code });
      return backToApp(req, { vercel: "error", reason: "save_failed" });
    }

    return backToApp(req, { vercel: "connected", user: userIdent });
  } catch (err) {
    if (req.signal.aborted || (err instanceof Error && err.name === "AbortError")) return backToApp(req, { vercel: "error", reason: "cancelled" });
    console.error("[vercel-callback] Unexpected error:", err instanceof Error ? err.name : "unknown");
    return backToApp(req, { vercel: "error", reason: "unexpected" });
  }
}
