"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DELETE = exports.GET = exports.POST = exports.dynamic = exports.runtime = void 0;
const server_1 = require("next/server");
const requestAuth_server_1 = require("@/lib/requestAuth.server");
const githubApp_server_1 = require("@/lib/githubApp.server");
const commandExecutionPolicy_1 = require("@/lib/commandExecutionPolicy");
const githubRepoTokens_server_1 = require("@/lib/githubRepoTokens.server");
exports.runtime = "nodejs";
exports.dynamic = "force-dynamic";
function respond(body, status) {
    return server_1.NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
/**
 * Receives a short-lived (<= 30 days) GitHub token for ONE repository from the
 * secure chat panel. The token is validated against GitHub, stored encrypted,
 * and never echoed back.
 */
async function POST(req) {
    const auth = await (0, requestAuth_server_1.requireVerifiedUser)(req);
    if (auth.response)
        return auth.response;
    let body;
    try {
        body = await req.json();
    }
    catch (_a) {
        return respond({ error: "Invalid request." }, 400);
    }
    const repo = (0, commandExecutionPolicy_1.normalizeRepositoryFullName)(body.repository);
    if (!repo)
        return respond({ error: "Choose a valid repository in owner/name format." }, 400);
    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (!token || token.length > 500 || /\s/.test(token) || !/^(github_pat_|ghp_|gho_|ghu_)[A-Za-z0-9_]+$/.test(token)) {
        return respond({ error: "That does not look like a GitHub personal access token." }, 400);
    }
    const headers = (0, githubApp_server_1.githubApiHeaders)(token);
    let userResponse;
    let repoResponse;
    try {
        [userResponse, repoResponse] = await Promise.all([
            fetch("https://api.github.com/user", { headers, cache: "no-store", signal: AbortSignal.timeout(15000) }),
            fetch(`https://api.github.com/repos/${repo}`, { headers, cache: "no-store", signal: AbortSignal.timeout(15000) }),
        ]);
    }
    catch (_b) {
        return respond({ error: "GitHub could not be reached. Please try again." }, 503);
    }
    if (!userResponse.ok)
        return respond({ error: "GitHub could not verify this token. Check it and try again." }, 401);
    // Fine-grained tokens report their expiry in this header; a token with no expiry is refused.
    const expires = (0, githubRepoTokens_server_1.parseTokenExpiration)(userResponse.headers.get("github-authentication-token-expiration"));
    if (!expires) {
        return respond({
            error: "This token must expire within 30 days. Create a new token with a 30-day expiry (not 'No expiration') and try again.",
            code: "token_expiry_invalid",
        }, 400);
    }
    if (!repoResponse.ok) {
        return respond({ error: `This token cannot access ${repo}. When you create it, select that repository.`, code: "token_no_access" }, 403);
    }
    const saved = await (0, githubRepoTokens_server_1.saveRepoToken)(auth.user.id, repo, token, expires);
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
exports.POST = POST;
async function GET(req) {
    const auth = await (0, requestAuth_server_1.requireVerifiedUser)(req);
    if (auth.response)
        return auth.response;
    return respond({ repositories: await (0, githubRepoTokens_server_1.listRepoTokenRepositories)(auth.user.id) }, 200);
}
exports.GET = GET;
async function DELETE(req) {
    const auth = await (0, requestAuth_server_1.requireVerifiedUser)(req);
    if (auth.response)
        return auth.response;
    const repo = (0, commandExecutionPolicy_1.normalizeRepositoryFullName)(req.nextUrl.searchParams.get("repository"));
    if (!repo)
        return respond({ error: "Choose a valid repository in owner/name format." }, 400);
    const removed = await (0, githubRepoTokens_server_1.deleteRepoToken)(auth.user.id, repo);
    return removed ? respond({ deleted: true }, 200) : respond({ error: "Could not remove the token." }, 503);
}
exports.DELETE = DELETE;
