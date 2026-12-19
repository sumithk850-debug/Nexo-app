import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { githubApiHeaders, resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";

export const runtime = "nodejs";

function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

// GET /api/github/repos?userId=xxx — list only repositories inside the
// installed GitHub App boundary (or the legacy OAuth account when no App exists).
export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get("userId");
  if (!userId) return new Response(JSON.stringify({ error: "Missing userId" }), { status: 400 });

  const verified = await requireVerifiedUser(req, userId);
  if (verified.response) return verified.response;

  const { data: connection } = await getSupabaseAdmin()
    .from("github_connections")
    .select("access_token, selected_repo, installation_id")
    .eq("user_id", verified.user.id)
    .maybeSingle();

  if (!connection) return new Response(JSON.stringify({ error: "GitHub not connected" }), { status: 404 });

  try {
    const credential = await resolveGithubConnectionCredential({
      installationId: connection.installation_id,
      encryptedOAuthToken: connection.access_token,
    });
    if (!credential || (connection.installation_id && credential.source !== "github-app")) {
      return new Response(JSON.stringify({
        error: "GitHub App installation credentials are unavailable. Reconnect the App; OAuth access cannot replace the App repository boundary.",
      }), { status: 401 });
    }

    let repos: any[] = [];
    if (credential.source === "github-app") {
      // Fetch every page so All Repositories really means every installed repo.
      for (let page = 1; page <= 100; page += 1) {
        const response = await fetch(
          "https://api.github.com/installation/repositories?per_page=100&page=" + page,
          { headers: githubApiHeaders(credential.token), cache: "no-store" }
        );
        if (!response.ok) {
          return new Response(JSON.stringify({ error: "Failed to fetch repositories from the GitHub App installation." }), { status: 502 });
        }
        const payload = await response.json();
        const batch = payload?.repositories;
        if (!Array.isArray(batch)) {
          return new Response(JSON.stringify({ error: "GitHub returned an invalid App repository list." }), { status: 502 });
        }
        repos.push(...batch);
        if (batch.length < 100) break;
      }
    } else {
      const response = await fetch("https://api.github.com/user/repos?sort=updated&per_page=100", {
        headers: githubApiHeaders(credential.token),
        cache: "no-store",
      });
      if (!response.ok) return new Response(JSON.stringify({ error: "Failed to fetch repos from GitHub" }), { status: 502 });
      const payload = await response.json();
      if (!Array.isArray(payload)) {
        return new Response(JSON.stringify({ error: "GitHub returned an invalid repository list" }), { status: 502 });
      }
      repos = payload;
    }

    const simplified = repos.map((repo: any) => ({
      id: repo.id,
      name: repo.name,
      fullName: repo.full_name,
      private: repo.private,
      defaultBranch: repo.default_branch,
      updatedAt: repo.updated_at,
    }));

    let selectedIsAvailable = simplified.some(
      (repo: any) => String(repo.fullName).toLowerCase() === String(connection.selected_repo ?? "").toLowerCase()
    );
    let selectedIsGone = false;
    if (connection.selected_repo && !selectedIsAvailable) {
      // A capped list cannot prove absence; directly verify the selected repo.
      try {
        const direct = await fetch("https://api.github.com/repos/" + connection.selected_repo, {
          headers: githubApiHeaders(credential.token),
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        });
        if (direct.ok) selectedIsAvailable = true;
        else selectedIsGone = direct.status === 404 || direct.status === 403 || direct.status === 401;
        if (!direct.ok && !selectedIsGone) selectedIsAvailable = true;
      } catch {
        selectedIsAvailable = true;
      }
    }

    if (connection.selected_repo && selectedIsGone) {
      await getSupabaseAdmin()
        .from("github_connections")
        .update({ selected_repo: null })
        .eq("user_id", verified.user.id);
    }

    return new Response(JSON.stringify({
      repos: simplified,
      selectedRepo: selectedIsAvailable ? connection.selected_repo : null,
      staleSelectedRepo: selectedIsAvailable ? null : connection.selected_repo,
      credentialSource: credential.source,
      repositoryScope: connection.selected_repo ? "selected-repository" : "all-installed-repositories",
    }), { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(JSON.stringify({ error: "Unexpected error fetching repos" }), { status: 500 });
  }
}

// POST /api/github/repos — set one active repo, or null for all installed repos.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return new Response(JSON.stringify({ error: "Invalid request body" }), { status: 400 });
  }

  const { userId, repoFullName } = body as { userId?: string; repoFullName?: string | null };
  if (!userId || !Object.prototype.hasOwnProperty.call(body, "repoFullName") || (repoFullName !== null && typeof repoFullName !== "string")) {
    return new Response(JSON.stringify({ error: "Missing userId or invalid repoFullName" }), { status: 400 });
  }
  if (
    typeof repoFullName === "string" &&
    (!/^[\w.-]+\/[\w.-]+$/.test(repoFullName) ||
      repoFullName.split("/").some((part) => part === "." || part === ".."))
  ) {
    return new Response(JSON.stringify({ error: "Invalid repository name" }), { status: 400 });
  }

  const verified = await requireVerifiedUser(req, userId);
  if (verified.response) return verified.response;

  const supabase = getSupabaseAdmin();
  const { data: connection, error: connectionError } = await supabase
    .from("github_connections")
    .select("access_token, installation_id")
    .eq("user_id", verified.user.id)
    .maybeSingle();
  if (connectionError || !connection) {
    return new Response(JSON.stringify({ error: "GitHub is not connected. Connect GitHub before selecting a repository." }), { status: 404 });
  }

  if (repoFullName === null) {
    const allCredential = await resolveGithubConnectionCredential({
      installationId: connection.installation_id,
      encryptedOAuthToken: connection.access_token,
    });
    if (!allCredential || (connection.installation_id && allCredential.source !== "github-app")) {
      return new Response(JSON.stringify({ error: "The GitHub App installation is unavailable. Reconnect it before enabling All Repositories." }), { status: 401 });
    }
    const { error } = await supabase
      .from("github_connections")
      .update({ selected_repo: null })
      .eq("user_id", verified.user.id);
    if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
    return new Response(JSON.stringify({
      success: true,
      selectedRepo: null,
      scope: connection.installation_id ? "all-installed-repositories" : "all-oauth-accessible-repositories",
    }), { status: 200 });
  }

  const credential = await resolveGithubConnectionCredential({
    installationId: connection.installation_id,
    encryptedOAuthToken: connection.access_token,
  });
  if (!credential || (connection.installation_id && credential.source !== "github-app")) {
    return new Response(JSON.stringify({
      error: "GitHub App installation credentials are unavailable. Reconnect the App; OAuth access cannot replace the App repository boundary.",
    }), { status: 401 });
  }

  const repoResponse = await fetch("https://api.github.com/repos/" + repoFullName, {
    headers: githubApiHeaders(credential.token),
    cache: "no-store",
  });
  if (!repoResponse.ok) {
    return new Response(JSON.stringify({
      error: "That repository is not available inside the connected GitHub access scope. Check the App installation permissions.",
      code: "REPOSITORY_NOT_AVAILABLE",
    }), { status: 403 });
  }

  const { error } = await supabase
    .from("github_connections")
    .update({ selected_repo: repoFullName })
    .eq("user_id", verified.user.id);
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });

  return new Response(JSON.stringify({ success: true, selectedRepo: repoFullName, scope: "selected-repository" }), { status: 200 });
}
