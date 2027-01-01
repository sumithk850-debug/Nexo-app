import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { findUserInstallation, githubApiHeaders } from "@/lib/githubApp.server";
import { encryptGithubToken } from "@/lib/githubToken.server";
import { createOAuthState, verifyOAuthState } from "@/lib/oauthState.server";

export const runtime = "nodejs";

const UPGRADE_STATE_COOKIE = "nexo_github_upgrade_state";

function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

// Never leak environment values or provider payloads to the browser: the OAuth
// callback only reports a short, safe reason and sends the user back to the app.
function backToApp(req: NextRequest, params: Record<string, string>) {
  const url = new URL("/", req.nextUrl.origin);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  const response = NextResponse.redirect(url.toString());
  response.cookies.set({ name: UPGRADE_STATE_COOKIE, value: "", path: "/api/github", maxAge: 0 });
  response.cookies.set({ name: "nexo_github_install_next", value: "", path: "/api/github", maxAge: 0 });
  response.cookies.set({ name: UPGRADE_STATE_COOKIE, value: "", path: "/api/github/app-callback", maxAge: 0 });
  return response;
}

async function isInstallationOwnedByToken(oauthToken: string, installationId: string): Promise<boolean> {
  try {
    const listed = await fetch("https://api.github.com/user/installations?per_page=100", {
      headers: githubApiHeaders(oauthToken),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!listed.ok) return true;
    const payload = (await listed.json()) as { installations?: Array<{ id?: number }> };
    return (
      Array.isArray(payload.installations) &&
      payload.installations.some((item) => String(item?.id) === installationId)
    );
  } catch {
    return true;
  }
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const signedState =
    req.nextUrl.searchParams.get("state") ??
    req.cookies.get(UPGRADE_STATE_COOKIE)?.value ??
    null;
  const userId = verifyOAuthState(signedState, "github");
  if (!code || !userId) {
    return backToApp(req, { github: "error", reason: "invalid_state" });
  }
  if (!process.env.GITHUB_OAUTH_CLIENT_ID || !process.env.GITHUB_OAUTH_CLIENT_SECRET) {
    console.error("[github-callback] OAuth app credentials are not configured");
    return backToApp(req, { github: "error", reason: "not_configured" });
  }
  try {
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_id: process.env.GITHUB_OAUTH_CLIENT_ID,
        client_secret: process.env.GITHUB_OAUTH_CLIENT_SECRET,
        code,
      }),
    });
    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;
    if (!accessToken) {
      console.error("[github-callback] Token exchange failed:", tokenData?.error);
      return backToApp(req, { github: "error", reason: "token_exchange_failed" });
    }
    const userRes = await fetch("https://api.github.com/user", {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/vnd.github+json" },
    });
    const githubUser = await userRes.json();
    const githubUsername = githubUser.login ?? "unknown";
    const incomingInstallationId = req.nextUrl.searchParams.get("installation_id");
    let verifiedInstallationId: string | null = null;
    if (incomingInstallationId && /^\d+$/.test(incomingInstallationId)) {
      const owned = await isInstallationOwnedByToken(accessToken, incomingInstallationId);
      if (!owned) {
        return backToApp(req, { github: "error", reason: "installation_not_owned" });
      }
      verifiedInstallationId = incomingInstallationId;
    }
    // Started from "Connect GitHub": finish the job by linking the App, or by opening its install screen.
    const installNext = req.cookies.get("nexo_github_install_next")?.value === "1";
    if (installNext && !verifiedInstallationId) {
      verifiedInstallationId = (await findUserInstallation(githubUsername))?.id ?? null;
    }
    const supabase = getSupabaseAdmin();
    const { data: existingConnection } = await supabase
      .from("github_connections")
      .select("selected_repo, installation_id")
      .eq("user_id", userId)
      .maybeSingle();
    const connectionRow = {
      user_id: userId,
      github_username: githubUsername,
      access_token: encryptGithubToken(accessToken),
      selected_repo: existingConnection?.selected_repo ?? null,
      installation_id: existingConnection?.installation_id ?? null,
      connected_at: new Date().toISOString(),
    };
    const { error: upsertError } = await supabase
      .from("github_connections")
      .upsert(
        verifiedInstallationId ? { ...connectionRow, installation_id: verifiedInstallationId } : connectionRow,
        { onConflict: "user_id" }
      );
    if (upsertError) {
      console.error("[github-callback] Failed to store connection:", upsertError.message);
      return backToApp(req, { github: "error", reason: "save_failed" });
    }
    const appSlug = process.env.GITHUB_APP_SLUG?.trim();
    if (installNext && !verifiedInstallationId && appSlug) {
      const install = NextResponse.redirect(`https://github.com/apps/${encodeURIComponent(appSlug)}/installations/new`);
      install.cookies.set({ name: UPGRADE_STATE_COOKIE, value: createOAuthState(userId, "github"), httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/github", maxAge: 15 * 60 });
      install.cookies.set({ name: "nexo_github_install_next", value: "", path: "/api/github", maxAge: 0 });
      return install;
    }
    return backToApp(req, {
      github: "connected",
      user: githubUsername,
      ...(verifiedInstallationId ? { mode: "app" } : {}),
    });
  } catch (err) {
    console.error("[github-callback] Unexpected error:", err);
    return backToApp(req, { github: "error", reason: "unexpected" });
  }
}
