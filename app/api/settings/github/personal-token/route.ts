import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { encryptGithubToken } from "@/lib/githubToken.server";
import { githubApiHeaders } from "@/lib/githubApp.server";
import { normalizeRepositoryFullName } from "@/lib/commandExecutionPolicy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function failure(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  let body: { token?: unknown };
  try {
    body = await req.json();
  } catch {
    return failure("Enter a GitHub personal access token.", 400);
  }
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token || token.length > 500 || /\s/.test(token)) {
    return failure("Enter a valid GitHub personal access token.", 400);
  }

  const admin = getSupabaseAdmin();
  const { data: connection, error } = await admin
    .from("github_connections")
    .select("selected_repo")
    .eq("user_id", auth.user.id)
    .maybeSingle();
  if (error || !connection?.selected_repo) return failure("Connect GitHub and select a repository first.", 409);

  const repo = normalizeRepositoryFullName(connection.selected_repo);
  if (!repo) return failure("The selected repository is invalid.", 400);

  const headers = githubApiHeaders(token);
  const [userResponse, repoResponse] = await Promise.all([
    fetch("https://api.github.com/user", { headers, cache: "no-store", signal: AbortSignal.timeout(15000) }),
    fetch(`https://api.github.com/repos/${repo}`, { headers, cache: "no-store", signal: AbortSignal.timeout(15000) }),
  ]);
  if (!userResponse.ok) return failure("GitHub could not verify this token. Check it and try again.", 401);
  if (!repoResponse.ok) return failure("This token cannot access the selected repository. Include that repository when creating the token.", 403);

  const encrypted = encryptGithubToken(token);
  const { error: updateError } = await admin
    .from("github_connections")
    .update({ access_token: encrypted })
    .eq("user_id", auth.user.id);
  if (updateError) return failure("Could not securely save the GitHub token. Please try again.", 503);

  return NextResponse.json({ saved: true, repository: repo }, { headers: { "Cache-Control": "no-store" } });
}
