import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { githubApiHeaders } from "@/lib/githubApp.server";
import { normalizeRepositoryFullName } from "@/lib/commandExecutionPolicy";
import { deleteRepoToken, listRepoTokenRepositories, parseTokenExpiration, saveRepoToken } from "@/lib/githubRepoTokens.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function respond(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Receives a short-lived (<= 30 days) GitHub token for ONE repository from the
 * secure chat panel. The token is validated against GitHub, stored encrypted,
 * and never echoed back.
 */
export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  let body: { repository?: unknown; token?: unknown };
  try { body = await req.json(); } catch { return respond({ error: "Invalid request." }, 400); }

  const repo = normalizeRepositoryFullName(body.repository);
  if (!repo) return respond({ error: "Choose a valid repository in owner/name format." }, 400);
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token || token.length > 500 || /\s/.test(token) || !/^(github_pat_|ghp_|gho_|ghu_)[A-Za-z0-9_]+$/.test(token)) {
    return respond({ error: "That does not look like a GitHub personal access token." }, 400);
  }

  const headers = githubApiHeaders(token);
  let userResponse: Response;
  let repoResponse: Response;
  try {
    [userResponse, repoResponse] = await Promise.all([
      fetch("https://api.github.com/user", { headers, cache: "no-store", signal: AbortSignal.timeout(15_000) }),
      fetch(`https://api.github.com/repos/${repo}`, { headers, cache: "no-store", signal: AbortSignal.timeout(15_000) }),
    ]);
  } catch {
    return respond({ error: "GitHub could not be reached. Please try again." }, 503);
  }
  if (!userResponse.ok) return respond({ error: "GitHub could not verify this token. Check it and try again." }, 401);

  // Fine-grained tokens report their expiry in this header; a token with no expiry is refused.
  const expires = parseTokenExpiration(userResponse.headers.get("github-authentication-token-expiration"));
  if (!expires) {
    return respond({
      error: "This token must expire within 30 days. Create a new token with a 30-day expiry (not 'No expiration') and try again.",
      code: "token_expiry_invalid",
    }, 400);
  }
  if (!repoResponse.ok) {
    return respond({ error: `This token cannot access ${repo}. When you create it, select that repository.`, code: "token_no_access" }, 403);
  }

  const saved = await saveRepoToken(auth.user.id, repo, token, expires);
  if (!saved.available) {
    return respond({
      error: saved.reason === "table_missing"
        ? "Temporary repository tokens are not set up yet. The site owner must run the 20261203_github_repo_tokens.sql migration in Supabase."
        : "Could not securely save the token. Please try again.",
      code: saved.reason === "table_missing" ? "table_missing" : "save_failed",
    }, 503);
  }
  return respond({ saved: true, repository: repo, expiresAt: expires.toISOString() }, 200);
}

export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  return respond({ repositories: await listRepoTokenRepositories(auth.user.id) }, 200);
}

export async function DELETE(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const repo = normalizeRepositoryFullName(req.nextUrl.searchParams.get("repository"));
  if (!repo) return respond({ error: "Choose a valid repository in owner/name format." }, 400);
  const removed = await deleteRepoToken(auth.user.id, repo);
  return removed ? respond({ deleted: true }, 200) : respond({ error: "Could not remove the token." }, 503);
}
