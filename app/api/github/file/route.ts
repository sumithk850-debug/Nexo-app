import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createInstallationAccessToken, githubApiHeaders, resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";

export const runtime = "nodejs";

function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

// GET /api/github/file?userId=...&path=... — fetch the current content of a
// file in the selected repository using the installed GitHub App when available.
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const userId = url.searchParams.get("userId");
  const path = url.searchParams.get("path");
  const requestedRepo = (url.searchParams.get("repository") ?? "").trim();

  if (!userId || !path) {
    return new Response(JSON.stringify({ error: "Missing userId or path" }), { status: 400 });
  }
  if (path.startsWith("/") || path.split("/").some((segment) => !segment || segment === "." || segment === "..")) {
    return new Response(JSON.stringify({ error: "Invalid repository path" }), { status: 400 });
  }
  const verified = await requireVerifiedUser(req, userId);
  if (verified.response) return verified.response;

  const { data: connection } = await getSupabaseAdmin()
    .from("github_connections")
    .select("access_token, selected_repo, installation_id")
    .eq("user_id", verified.user.id)
    .maybeSingle();

  if (!connection) {
    return new Response(JSON.stringify({ error: "GitHub connection missing." }), { status: 404 });
  }
  const targetRepo = connection.selected_repo ?? requestedRepo;
  if (!targetRepo) {
    return new Response(JSON.stringify({ error: "All Repositories is enabled. Provide the exact owner/repository to read this file." }), { status: 400 });
  }
  if (connection.selected_repo && requestedRepo && requestedRepo.toLowerCase() !== connection.selected_repo.toLowerCase()) {
    return new Response(JSON.stringify({ error: "Settings restricts access to the repository selected there." }), { status: 403 });
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(targetRepo)) {
    return new Response(JSON.stringify({ error: "Invalid repository target." }), { status: 400 });
  }

  try {
    let credential = await resolveGithubConnectionCredential({
      installationId: connection.installation_id,
      encryptedOAuthToken: connection.access_token,
    });
    if (!credential || (connection.installation_id && credential.source !== "github-app")) {
      return new Response(JSON.stringify({ error: "The GitHub App installation is unavailable. Reconnect it before reading repository files." }), { status: 401 });
    }
    if (credential.source === "github-app" && connection.installation_id) {
      const access = await fetch("https://api.github.com/repos/" + targetRepo, {
        headers: githubApiHeaders(credential.token), cache: "no-store",
      });
      if (!access.ok) return new Response(JSON.stringify({ error: "The requested repository is not included in the GitHub App installation." }), { status: 403 });
      const metadata = await access.json() as { id?: number };
      if (!Number.isSafeInteger(metadata.id)) return new Response(JSON.stringify({ error: "GitHub did not return a valid repository id." }), { status: 409 });
      const scoped = await createInstallationAccessToken(connection.installation_id, [metadata.id as number]);
      credential = { token: scoped.token, source: "github-app", expiresAt: scoped.expiresAt };
    }


    const fileUrl = `https://api.github.com/repos/${targetRepo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
    let response = await fetch(fileUrl, {
      headers: githubApiHeaders(credential.token),
      cache: "no-store",
    });

    if (!response.ok) {
      return new Response(JSON.stringify({ error: `GitHub API error: ${response.status}` }), { status: response.status });
    }

    const payload = await response.json();
    if (!payload.content || payload.encoding !== "base64") {
      return new Response(JSON.stringify({ error: "Could not decode file content" }), { status: 502 });
    }

    const content = Buffer.from(String(payload.content).replace(/\s/g, ""), "base64").toString("utf-8");
    return new Response(JSON.stringify({ content, sha: payload.sha }), {
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("[github-file] Error fetching file:", error);
    return new Response(JSON.stringify({ error: "Failed to fetch file" }), { status: 500 });
  }
}
