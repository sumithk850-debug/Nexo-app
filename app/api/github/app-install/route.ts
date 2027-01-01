import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { findUserInstallation, isGitHubAppConfigured } from "@/lib/githubApp.server";
import { createOAuthState } from "@/lib/oauthState.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";

export const runtime = "nodejs";

const UPGRADE_STATE_COOKIE = "nexo_github_upgrade_state";
const INSTALL_NEXT_COOKIE = "nexo_github_install_next";

export async function POST(req: NextRequest) {
  const verified = await requireVerifiedUser(req);
  if (verified.response) return verified.response;

  const appSlug = process.env.GITHUB_APP_SLUG?.trim();
  if (!appSlug || !isGitHubAppConfigured()) {
    return NextResponse.json(
      { error: "GitHub Read & Write Access is not configured on this service yet." },
      { status: 503 }
    );
  }

  // GitHub sends installers to the App's configured Setup URL after installation.
  // Keep the signed initiating-user state in a first-party, short-lived Lax cookie
  // so it survives that top-level return even when GitHub does not echo custom query
  // parameters from the installation URL.
  // GitHub shows its install screen only when the App is not on the account yet. When it already is,
  // /installations/new opens GitHub's settings page and never comes back, so handle that case here.
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: connection } = await admin
    .from("github_connections")
    .select("github_username, access_token, installation_id")
    .eq("user_id", verified.user.id)
    .maybeSingle();

  let url = `https://github.com/apps/${encodeURIComponent(appSlug)}/installations/new`;
  let installNext = false;
  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
  if (connection?.access_token && connection.github_username) {
    const found = await findUserInstallation(connection.github_username);
    if (found && found.id !== String(connection.installation_id ?? "")) {
      // Installed but not linked here yet: link it and stay in the app.
      const { error } = await admin.from("github_connections").update({ installation_id: found.id }).eq("user_id", verified.user.id);
      if (error) return NextResponse.json({ error: "The GitHub connection could not be saved." }, { status: 500 });
      url = `${req.nextUrl.origin}/?github=connected&mode=app`;
    } else if (found?.htmlUrl) {
      // Already linked: changing repositories or permissions happens on GitHub's settings page.
      url = found.htmlUrl;
    }
  } else if (clientId) {
    // Sign in first, to learn whose account this is; the callback then opens the install screen if needed.
    const authorize = new URL("https://github.com/login/oauth/authorize");
    authorize.searchParams.set("client_id", clientId);
    authorize.searchParams.set("redirect_uri", `${req.nextUrl.origin}/api/github/callback`);
    authorize.searchParams.set("scope", "repo workflow read:user");
    authorize.searchParams.set("state", createOAuthState(verified.user.id, "github"));
    url = authorize.toString();
    installNext = true;
  }

  const response = NextResponse.json({ authorizationUrl: url });
  const cookie = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/api/github", maxAge: 15 * 60 };
  response.cookies.set({ name: UPGRADE_STATE_COOKIE, value: createOAuthState(verified.user.id, "github"), ...cookie });
  response.cookies.set({ name: INSTALL_NEXT_COOKIE, value: installNext ? "1" : "", ...cookie, maxAge: installNext ? cookie.maxAge : 0 });
  return response;
}
