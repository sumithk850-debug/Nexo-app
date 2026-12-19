import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { verifyOAuthState } from "@/lib/oauthState.server";
import { githubApiHeaders } from "@/lib/githubApp.server";
import { encryptGithubToken } from "@/lib/githubToken.server";
import { resolveGithubOAuthToken } from "@/lib/githubOAuth.server";

export const runtime = "nodejs";

const UPGRADE_STATE_COOKIE = "nexo_github_upgrade_state";

function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

function backToApp(req: NextRequest, params: Record<string, string>) {
  const url = new URL("/", req.nextUrl.origin);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = NextResponse.redirect(url);
  response.cookies.set({ name: UPGRADE_STATE_COOKIE, value: "", path: "/api/github", maxAge: 0 });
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
    // Network trouble must not block a legitimate installation.
    return true;
  }
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const installationId = req.nextUrl.searchParams.get("installation_id");
  const setupAction = req.nextUrl.searchParams.get("setup_action");
  const signedState =
    req.nextUrl.searchParams.get("state") ??
    req.cookies.get(UPGRADE_STATE_COOKIE)?.value ??
    null;
  const userId = verifyOAuthState(signedState, "github");
  if (!userId) return backToApp(req, { github: "error", reason: "invalid_upgrade_state" });
  if (!installationId || !/^\d+$/.test(installationId)) {
    return backToApp(req, { github: "error", reason: "missing_installation" });
  }
  // GitHub can call the setup URL after an installation is updated or suspended.
  // Only a completed installation is a usable write upgrade.
  if (setupAction === "suspend") {
    return backToApp(req, { github: "error", reason: "installation_suspended" });
  }

  const admin = getSupabaseAdmin();
  const { data: existing } = await admin
    .from("github_connections")
    .select("github_username, access_token, selected_repo")
    .eq("user_id", userId)
    .maybeSingle();

  let oauthToken: string | null = existing?.access_token
    ? resolveGithubOAuthToken(existing.access_token)
    : null;
  let encryptedAccessToken: string | null = existing?.access_token ?? null;
  let githubUsername: string | null = existing?.github_username ?? null;

  // When "Request user authorization (OAuth) during installation" is enabled on the
  // GitHub App, GitHub returns an authorization code alongside installation_id.
  // Exchange it so first-time users can connect in a single "Install & Authorize" step.
  if (code) {
    const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
    const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      console.error("[github-app-callback] OAuth app credentials are not configured");
      return backToApp(req, { github: "error", reason: "not_configured" });
    }
    try {
      const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      const tokenData = (await tokenRes.json()) as { access_token?: string; error?: string };
      if (!tokenData.access_token) {
        console.error("[github-app-callback] Token exchange failed:", tokenData?.error);
        return backToApp(req, { github: "error", reason: "token_exchange_failed" });
      }
      oauthToken = tokenData.access_token;
      encryptedAccessToken = encryptGithubToken(oauthToken);

      const userRes = await fetch("https://api.github.com/user", {
        headers: githubApiHeaders(oauthToken),
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (userRes.ok) {
        const ghUser = (await userRes.json()) as { login?: string };
        githubUsername = ghUser.login ?? githubUsername ?? "unknown";
      }
    } catch (err) {
      console.error("[github-app-callback] Unexpected OAuth exchange error:", err);
      return backToApp(req, { github: "error", reason: "unexpected" });
    }
  }

  // The installation id comes from the URL: make sure it belongs to this user, so nobody can attach
  // someone else's installation (and its repositories) to their own account.
  if (oauthToken) {
    const owned = await isInstallationOwnedByToken(oauthToken, installationId);
    if (!owned) return backToApp(req, { github: "error", reason: "installation_not_owned" });
  }

  if (!encryptedAccessToken) {
    return backToApp(req, { github: "error", reason: "oauth_authorization_required" });
  }

  const { error } = await admin
    .from("github_connections")
    .upsert(
      {
        user_id: userId,
        github_username: githubUsername ?? "unknown",
        access_token: encryptedAccessToken,
        selected_repo: existing?.selected_repo ?? null,
        installation_id: installationId,
        connected_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );
  if (error) {
    console.error("[github-app-callback] Could not save installation", error?.message);
    return backToApp(req, { github: "error", reason: "installation_save_failed" });
  }

  return backToApp(req, {
    github: "connected",
    mode: "app",
    ...(githubUsername ? { user: githubUsername } : {}),
  });
}
