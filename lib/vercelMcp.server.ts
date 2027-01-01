import "server-only";
import { createClient } from "@supabase/supabase-js";
import { decryptIntegrationToken, encryptIntegrationToken } from "@/lib/integrationToken.server";
import { getPublicSiteUrl } from "@/lib/siteUrl.server";
import { VERCEL_MCP_RESOURCE, isVercelUrl, parseAuthorizationServer, vercelMcpClientMetadata, type AuthorizationServer } from "@/lib/vercelMcpOAuth";

const TABLE = "vercel_mcp_connections";

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    return response.ok ? await response.json() as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** Asks the MCP server which authorization server it uses, then reads that server's metadata. */
export async function discoverVercelAuthorizationServer(): Promise<AuthorizationServer | null> {
  const resource = await getJson(`${VERCEL_MCP_RESOURCE}/.well-known/oauth-protected-resource`);
  const listed = Array.isArray(resource?.authorization_servers) ? resource.authorization_servers[0] : null;
  const issuer = (isVercelUrl(listed) ? listed : VERCEL_MCP_RESOURCE).replace(/\/+$/, "");
  return parseAuthorizationServer(await getJson(`${issuer}/.well-known/oauth-authorization-server`));
}

async function requestTokens(server: AuthorizationServer, fields: Record<string, string>) {
  const response = await fetch(server.tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: vercelMcpClientMetadata(getPublicSiteUrl()).client_id, resource: VERCEL_MCP_RESOURCE, ...fields }).toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  const data = await response.json().catch(() => null) as { access_token?: string; refresh_token?: string; expires_in?: number } | null;
  if (!response.ok || !data?.access_token) return null;
  const seconds = Number(data.expires_in);
  return {
    access_token: encryptIntegrationToken(data.access_token),
    ...(data.refresh_token ? { refresh_token: encryptIntegrationToken(data.refresh_token) } : {}),
    access_token_expires_at: seconds > 0 ? new Date(Date.now() + seconds * 1000).toISOString() : null,
    accessToken: data.access_token,
  };
}

export async function connectVercelMcp(userId: string, code: string, codeVerifier: string): Promise<"ok" | "unavailable" | "rejected" | "save_failed"> {
  const server = await discoverVercelAuthorizationServer();
  if (!server) return "unavailable";
  const tokens = await requestTokens(server, { grant_type: "authorization_code", code, code_verifier: codeVerifier, redirect_uri: vercelMcpClientMetadata(getPublicSiteUrl()).redirect_uris[0] });
  if (!tokens) return "rejected";
  const { accessToken: _plain, ...stored } = tokens;
  const { error } = await admin().from(TABLE).upsert({ user_id: userId, refresh_token: null, connected_at: new Date().toISOString(), ...stored }, { onConflict: "user_id" });
  return error ? "save_failed" : "ok";
}

async function readRow(userId: string) {
  const { data, error } = await admin().from(TABLE).select("access_token, refresh_token, access_token_expires_at").eq("user_id", userId).maybeSingle();
  return error ? null : data as { access_token: string; refresh_token: string | null; access_token_expires_at: string | null } | null;
}

const fresh = (expiresAt: string | null) => !expiresAt || Date.parse(expiresAt) > Date.now() + 60_000;

/** A usable MCP access token, or null (not connected, table not migrated yet, or sign-in needed again). */
export async function getVercelMcpToken(userId: string): Promise<string | null> {
  try {
    const row = await readRow(userId);
    if (!row) return null;
    if (fresh(row.access_token_expires_at)) return decryptIntegrationToken(row.access_token);
    if (!row.refresh_token) return null;
    const server = await discoverVercelAuthorizationServer();
    const tokens = server ? await requestTokens(server, { grant_type: "refresh_token", refresh_token: decryptIntegrationToken(row.refresh_token) }) : null;
    if (!tokens) {
      // Another request may have rotated the refresh token first: use what it saved.
      const latest = await readRow(userId);
      return latest && latest.access_token !== row.access_token && fresh(latest.access_token_expires_at) ? decryptIntegrationToken(latest.access_token) : null;
    }
    const { accessToken, ...stored } = tokens;
    await admin().from(TABLE).update(stored).eq("user_id", userId).eq("access_token", row.access_token);
    return accessToken;
  } catch {
    return null;
  }
}

export async function hasVercelMcpConnection(userId: string): Promise<boolean> {
  return Boolean(await readRow(userId).catch(() => null));
}

export async function disconnectVercelMcp(userId: string): Promise<void> {
  await admin().from(TABLE).delete().eq("user_id", userId);
}
