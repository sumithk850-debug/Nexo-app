// KYVORIX AI — OAuth for the Vercel MCP server. Pure and dependency-free.
//
// KYVORIX identifies itself with a Client ID Metadata Document: its client_id is the https URL of a JSON file
// this app serves, so no app registration or client secret is needed. The user still signs in and approves.

export const VERCEL_MCP_RESOURCE = "https://mcp.vercel.com";
export const VERCEL_MCP_CLIENT_PATH = "/api/vercel/mcp/client";
export const VERCEL_MCP_CALLBACK_PATH = "/api/vercel/mcp/callback";
export const VERCEL_MCP_PKCE_COOKIE = "nexo_vercel_mcp_verifier";

export function vercelMcpClientMetadata(siteUrl: string) {
  return {
    client_id: `${siteUrl}${VERCEL_MCP_CLIENT_PATH}`,
    client_name: "KYVORIX AI",
    client_uri: siteUrl,
    redirect_uris: [`${siteUrl}${VERCEL_MCP_CALLBACK_PATH}`],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

export interface AuthorizationServer {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  scopes: string[];
}

/** Sign-in pages and tokens are only ever exchanged with Vercel's own https hosts. */
export function isVercelUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "vercel.com" || url.hostname.endsWith(".vercel.com"));
  } catch {
    return false;
  }
}

export function parseAuthorizationServer(metadata: unknown): AuthorizationServer | null {
  const record = (metadata && typeof metadata === "object" ? metadata : {}) as Record<string, unknown>;
  if (!isVercelUrl(record.authorization_endpoint) || !isVercelUrl(record.token_endpoint)) return null;
  const scopes = Array.isArray(record.scopes_supported) ? record.scopes_supported.filter((item): item is string => typeof item === "string") : [];
  return { authorizationEndpoint: record.authorization_endpoint, tokenEndpoint: record.token_endpoint, scopes };
}

export function vercelMcpAuthorizationUrl(server: AuthorizationServer, input: { siteUrl: string; state: string; challenge: string }): string {
  const client = vercelMcpClientMetadata(input.siteUrl);
  const url = new URL(server.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", client.client_id);
  url.searchParams.set("redirect_uri", client.redirect_uris[0]);
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", VERCEL_MCP_RESOURCE);
  // Without offline_access there is no refresh token and the connection would end within the hour.
  if (server.scopes.includes("offline_access")) url.searchParams.set("scope", "offline_access");
  return url.toString();
}
