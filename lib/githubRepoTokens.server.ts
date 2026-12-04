import "server-only";

import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { decryptGithubToken, encryptGithubToken } from "@/lib/githubToken.server";
import { normalizeRepositoryFullName } from "@/lib/commandExecutionPolicy";

/** A token must expire within this many days (30, plus a day of slack for time zones). */
export const REPO_TOKEN_MAX_DAYS = 31;

export type StoredRepoToken = { token: string; expiresAt: string };
export type RepoTokenStoreResult<T> =
  | { available: true; value: T }
  | { available: false; reason: "table_missing" | "error" };

function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  // 42P01 = Postgres "undefined_table"; PGRST205 = PostgREST "table not in schema cache".
  return error.code === "42P01" || error.code === "PGRST205" || /does not exist|schema cache/i.test(error.message ?? "");
}

/**
 * Parses GitHub's `github-authentication-token-expiration` header
 * (for example "2026-12-31 08:00:00 UTC") and enforces the 30-day rule.
 * Returns null when the token never expires, already expired, or lasts too long.
 */
export function parseTokenExpiration(header: string | null, now = Date.now()): Date | null {
  if (!header) return null;
  const normalized = header.trim().replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/, "$1T$2Z");
  const expires = new Date(normalized);
  if (!Number.isFinite(expires.getTime())) return null;
  if (expires.getTime() <= now) return null;
  if (expires.getTime() - now > REPO_TOKEN_MAX_DAYS * 24 * 60 * 60 * 1000) return null;
  return expires;
}

export async function saveRepoToken(userId: string, repository: string, token: string, expiresAt: Date): Promise<RepoTokenStoreResult<true>> {
  const repo = normalizeRepositoryFullName(repository);
  if (!repo) return { available: false, reason: "error" };
  const { error } = await getSupabaseAdmin().from("github_repo_tokens").upsert({
    user_id: userId,
    repo_full_name: repo,
    encrypted_token: encryptGithubToken(token),
    expires_at: expiresAt.toISOString(),
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,repo_full_name" });
  if (error) return { available: false, reason: isMissingTable(error) ? "table_missing" : "error" };
  return { available: true, value: true };
}

/** Returns the stored token for this repository, or null when none exists or it has expired (expired rows are deleted). */
export async function getRepoToken(userId: string, repository: string): Promise<StoredRepoToken | null> {
  const repo = normalizeRepositoryFullName(repository);
  if (!repo) return null;
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("github_repo_tokens")
    .select("encrypted_token, expires_at")
    .eq("user_id", userId)
    .eq("repo_full_name", repo)
    .maybeSingle();
  if (error || !data) return null;
  if (Date.parse(data.expires_at) <= Date.now()) {
    await admin.from("github_repo_tokens").delete().eq("user_id", userId).eq("repo_full_name", repo);
    return null;
  }
  try {
    return { token: decryptGithubToken(data.encrypted_token), expiresAt: data.expires_at };
  } catch {
    return null;
  }
}

export async function deleteRepoToken(userId: string, repository: string): Promise<boolean> {
  const repo = normalizeRepositoryFullName(repository);
  if (!repo) return false;
  const { error } = await getSupabaseAdmin().from("github_repo_tokens").delete().eq("user_id", userId).eq("repo_full_name", repo);
  return !error;
}

/** Lists repositories that have a live token. Never returns a token. */
export async function listRepoTokenRepositories(userId: string): Promise<Array<{ repository: string; expiresAt: string }>> {
  const { data, error } = await getSupabaseAdmin()
    .from("github_repo_tokens")
    .select("repo_full_name, expires_at")
    .eq("user_id", userId)
    .gt("expires_at", new Date().toISOString())
    .order("expires_at", { ascending: true })
    .limit(25);
  if (error || !data) return [];
  return data.map((row: { repo_full_name: string; expires_at: string }) => ({ repository: row.repo_full_name, expiresAt: row.expires_at }));
}
