"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.listRepoTokenRepositories = exports.deleteRepoToken = exports.getRepoToken = exports.saveRepoToken = exports.parseTokenExpiration = exports.REPO_TOKEN_MAX_DAYS = void 0;
require("server-only");
const supabaseAdmin_server_1 = require("@/lib/supabaseAdmin.server");
const githubToken_server_1 = require("@/lib/githubToken.server");
const commandExecutionPolicy_1 = require("@/lib/commandExecutionPolicy");
/** A token must expire within this many days (30, plus a day of slack for time zones). */
exports.REPO_TOKEN_MAX_DAYS = 31;
function isMissingTable(error) {
    var _a;
    if (!error)
        return false;
    // 42P01 = Postgres "undefined_table"; PGRST205 = PostgREST "table not in schema cache".
    return error.code === "42P01" || error.code === "PGRST205" || /does not exist|schema cache/i.test((_a = error.message) !== null && _a !== void 0 ? _a : "");
}
/**
 * Parses GitHub's `github-authentication-token-expiration` header
 * (for example "2026-12-31 08:00:00 UTC") and enforces the 30-day rule.
 * Returns null when the token never expires, already expired, or lasts too long.
 */
function parseTokenExpiration(header, now = Date.now()) {
    if (!header)
        return null;
    const normalized = header.trim().replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/, "$1T$2Z");
    const expires = new Date(normalized);
    if (!Number.isFinite(expires.getTime()))
        return null;
    if (expires.getTime() <= now)
        return null;
    if (expires.getTime() - now > exports.REPO_TOKEN_MAX_DAYS * 24 * 60 * 60 * 1000)
        return null;
    return expires;
}
exports.parseTokenExpiration = parseTokenExpiration;
async function saveRepoToken(userId, repository, token, expiresAt) {
    const repo = (0, commandExecutionPolicy_1.normalizeRepositoryFullName)(repository);
    if (!repo)
        return { available: false, reason: "error" };
    const { error } = await (0, supabaseAdmin_server_1.getSupabaseAdmin)().from("github_repo_tokens").upsert({
        user_id: userId,
        repo_full_name: repo,
        encrypted_token: (0, githubToken_server_1.encryptGithubToken)(token),
        expires_at: expiresAt.toISOString(),
        updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,repo_full_name" });
    if (error)
        return { available: false, reason: isMissingTable(error) ? "table_missing" : "error" };
    return { available: true, value: true };
}
exports.saveRepoToken = saveRepoToken;
/** Returns the stored token for this repository, or null when none exists or it has expired (expired rows are deleted). */
async function getRepoToken(userId, repository) {
    const repo = (0, commandExecutionPolicy_1.normalizeRepositoryFullName)(repository);
    if (!repo)
        return null;
    const admin = (0, supabaseAdmin_server_1.getSupabaseAdmin)();
    const { data, error } = await admin
        .from("github_repo_tokens")
        .select("encrypted_token, expires_at")
        .eq("user_id", userId)
        .eq("repo_full_name", repo)
        .maybeSingle();
    if (error || !data)
        return null;
    if (Date.parse(data.expires_at) <= Date.now()) {
        await admin.from("github_repo_tokens").delete().eq("user_id", userId).eq("repo_full_name", repo);
        return null;
    }
    try {
        return { token: (0, githubToken_server_1.decryptGithubToken)(data.encrypted_token), expiresAt: data.expires_at };
    }
    catch (_a) {
        return null;
    }
}
exports.getRepoToken = getRepoToken;
async function deleteRepoToken(userId, repository) {
    const repo = (0, commandExecutionPolicy_1.normalizeRepositoryFullName)(repository);
    if (!repo)
        return false;
    const { error } = await (0, supabaseAdmin_server_1.getSupabaseAdmin)().from("github_repo_tokens").delete().eq("user_id", userId).eq("repo_full_name", repo);
    return !error;
}
exports.deleteRepoToken = deleteRepoToken;
/** Lists repositories that have a live token. Never returns a token. */
async function listRepoTokenRepositories(userId) {
    const { data, error } = await (0, supabaseAdmin_server_1.getSupabaseAdmin)()
        .from("github_repo_tokens")
        .select("repo_full_name, expires_at")
        .eq("user_id", userId)
        .gt("expires_at", new Date().toISOString())
        .order("expires_at", { ascending: true })
        .limit(25);
    if (error || !data)
        return [];
    return data.map((row) => ({ repository: row.repo_full_name, expiresAt: row.expires_at }));
}
exports.listRepoTokenRepositories = listRepoTokenRepositories;
