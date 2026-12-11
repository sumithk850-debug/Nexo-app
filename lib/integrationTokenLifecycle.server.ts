import "server-only";
import { randomUUID } from "crypto";
import { createClient } from "@supabase/supabase-js";
import { decryptIntegrationToken, encryptIntegrationToken } from "@/lib/integrationToken.server";

type Provider = "vercel" | "supabase";
type ConnectionRow = {
  user_id: string;
  access_token: string;
  refresh_token: string | null;
  access_token_expires_at: string | null;
  token_type?: string | null;
  token_scopes?: string | null;
  refresh_lease_id?: string | null;
  refresh_lease_until?: string | null;
  vercel_username?: string | null;
  supabase_username?: string | null;
};
type RefreshedTokens = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
};

export class IntegrationTokenError extends Error {
  constructor(
    readonly provider: Provider,
    readonly code: "not_connected" | "reauthorization_required" | "refresh_failed" | "storage_failed" | "cancelled",
    readonly status?: number,
  ) {
    super(`${provider} integration: ${code}`);
    this.name = "IntegrationTokenError";
  }
}

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new IntegrationTokenError("supabase", "storage_failed");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function table(provider: Provider) {
  return provider === "vercel" ? "vercel_connections" : "supabase_connections";
}

function usernameColumn(provider: Provider) {
  return provider === "vercel" ? "vercel_username" : "supabase_username";
}

async function readRow(provider: Provider, userId: string, signal?: AbortSignal): Promise<ConnectionRow | null> {
  if (signal?.aborted) throw new IntegrationTokenError(provider, "cancelled");
  let query = admin().from(table(provider))
    .select(`user_id, access_token, refresh_token, access_token_expires_at, token_type, token_scopes, refresh_lease_id, refresh_lease_until, ${usernameColumn(provider)}`)
    .eq("user_id", userId);
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query.maybeSingle();
  if (error) throw new IntegrationTokenError(provider, "storage_failed");
  return data as ConnectionRow | null;
}

function decode(row: ConnectionRow, provider: Provider) {
  try {
    return {
      userId: row.user_id,
      username: (row as Record<string, unknown>)[usernameColumn(provider)] as string | null ?? null,
      accessToken: decryptIntegrationToken(row.access_token),
    };
  } catch {
    throw new IntegrationTokenError(provider, "reauthorization_required");
  }
}

async function providerRefresh(provider: Provider, refreshToken: string): Promise<RefreshedTokens> {
  const form = new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken });
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (provider === "vercel") {
    const clientId = process.env.VERCEL_CLIENT_ID;
    const clientSecret = process.env.VERCEL_CLIENT_SECRET;
    if (!clientId || !clientSecret) throw new IntegrationTokenError(provider, "reauthorization_required");
    form.set("client_id", clientId);
    form.set("client_secret", clientSecret);
  } else {
    const clientId = process.env.SUPABASE_OAUTH_CLIENT_ID;
    const clientSecret = process.env.SUPABASE_OAUTH_CLIENT_SECRET;
    if (!clientId || !clientSecret) throw new IntegrationTokenError(provider, "reauthorization_required");
    headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException("Token refresh timed out", "TimeoutError")), 12_000);
  // Once dispatched, a rotating refresh exchange must finish independently of the
  // caller's connection. Aborting it could consume the single-use refresh token
  // while discarding the replacement pair. The bounded timeout still limits work.
  try {
    const endpoint = provider === "vercel"
      ? "https://api.vercel.com/login/oauth/token"
      : "https://api.supabase.com/v1/oauth/token";
    const response = await fetch(endpoint, { method: "POST", headers, body: form.toString(), signal: controller.signal, cache: "no-store" });
    const data = await response.json().catch(() => null) as RefreshedTokens | null;
    if (!response.ok || !data || typeof data.access_token !== "string" || !data.access_token) {
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        throw new IntegrationTokenError(provider, "reauthorization_required", response.status);
      }
      throw new IntegrationTokenError(provider, "refresh_failed", response.status || 502);
    }
    return data;
  } catch (error) {
    if (error instanceof IntegrationTokenError) throw error;
    if (controller.signal.aborted && controller.signal.reason instanceof Error && controller.signal.reason.name === "TimeoutError") {
      throw new IntegrationTokenError(provider, "refresh_failed", 504);
    }
    throw new IntegrationTokenError(provider, "refresh_failed", 502);
  } finally {
    clearTimeout(timeout);
  }
}

async function releaseLease(provider: Provider, userId: string, leaseId: string) {
  await admin().from(table(provider)).update({ refresh_lease_id: null, refresh_lease_until: null })
    .eq("user_id", userId).eq("refresh_lease_id", leaseId);
}

async function refresh(provider: Provider, userId: string, signal?: AbortSignal) {
  const db = admin();
  const leaseId = randomUUID();
  const rpc = provider === "vercel" ? "acquire_vercel_refresh_lease" : "acquire_supabase_refresh_lease";
  const { data, error } = await db.rpc(rpc, { p_user_id: userId, p_lease_id: leaseId, p_lease_seconds: 30 });
  if (error) throw new IntegrationTokenError(provider, "storage_failed");
  const claimed = Array.isArray(data) ? data[0] as Record<string, string> | undefined : undefined;

  if (!claimed) {
    // Another request owns the rotating refresh token. Wait for its atomic
    // commit, then read the replacement pair; never race the provider token.
    for (let attempt = 0; attempt < 12; attempt++) {
      if (signal?.aborted) throw new IntegrationTokenError(provider, "cancelled");
      await new Promise(resolve => setTimeout(resolve, 250));
      const latest = await readRow(provider, userId, signal);
      if (!latest) throw new IntegrationTokenError(provider, "not_connected");
      const expiresAt = latest.access_token_expires_at ? Date.parse(latest.access_token_expires_at) : 0;
      if (expiresAt > Date.now() + 30_000) return decode(latest, provider);
      if (!latest.refresh_lease_id || (latest.refresh_lease_until && Date.parse(latest.refresh_lease_until) < Date.now())) break;
    }
    throw new IntegrationTokenError(provider, "refresh_failed", 409);
  }

  try {
    const encryptedRefresh = claimed.refresh_token;
    const currentRefresh = decryptIntegrationToken(encryptedRefresh);
    const tokens = await providerRefresh(provider, currentRefresh);
    const expiresAt = Number.isFinite(tokens.expires_in) && (tokens.expires_in ?? 0) > 0
      ? new Date(Date.now() + (tokens.expires_in as number) * 1000).toISOString()
      : null;
    const update: Record<string, unknown> = {
      access_token: encryptIntegrationToken(tokens.access_token),
      access_token_expires_at: expiresAt,
      token_type: tokens.token_type ?? "Bearer",
      token_scopes: tokens.scope ?? null,
      refresh_lease_id: null,
      refresh_lease_until: null,
    };
    // Providers may omit refresh_token when they do not rotate; preserve the
    // still-valid prior token in that case.
    if (tokens.refresh_token) update.refresh_token = encryptIntegrationToken(tokens.refresh_token);
    const { data: saved, error: saveError } = await db.from(table(provider)).update(update)
      .eq("user_id", userId).eq("refresh_lease_id", leaseId).select("user_id, access_token, refresh_token, access_token_expires_at, vercel_username, supabase_username").maybeSingle();
    if (saveError || !saved) throw new IntegrationTokenError(provider, "storage_failed");
    const connection = decode(saved as ConnectionRow, provider);
    // The rotated pair is now durable; honour a disconnect without risking token loss.
    if (signal?.aborted) throw new IntegrationTokenError(provider, "cancelled");
    return connection;
  } catch (error) {
    await releaseLease(provider, userId, leaseId);
    if (error instanceof IntegrationTokenError) throw error;
    throw new IntegrationTokenError(provider, "refresh_failed", 502);
  }
}

async function resolve(provider: Provider, userId: string, options: { forceRefresh?: boolean; signal?: AbortSignal } = {}) {
  if (!userId) throw new IntegrationTokenError(provider, "not_connected");
  if (options.signal?.aborted) throw new IntegrationTokenError(provider, "cancelled");
  const row = await readRow(provider, userId, options.signal);
  if (!row?.access_token) throw new IntegrationTokenError(provider, "not_connected");
  const hasRefresh = Boolean(row.refresh_token);
  const expiry = row.access_token_expires_at ? Date.parse(row.access_token_expires_at) : null;
  const shouldRefresh = hasRefresh && (options.forceRefresh === true || expiry === null || expiry <= Date.now() + 90_000);
  if (shouldRefresh) return refresh(provider, userId, options.signal);
  if (options.forceRefresh && !hasRefresh) throw new IntegrationTokenError(provider, "reauthorization_required", 401);
  return decode(row, provider);
}

export function getVercelConnection(userId: string, options?: { forceRefresh?: boolean; signal?: AbortSignal }) {
  return resolve("vercel", userId, options);
}

export function getSupabaseConnection(userId: string, options?: { forceRefresh?: boolean; signal?: AbortSignal }) {
  return resolve("supabase", userId, options);
}
