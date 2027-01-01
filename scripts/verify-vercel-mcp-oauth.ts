import assert from "node:assert/strict";
import { isVercelUrl, parseAuthorizationServer, vercelMcpAuthorizationUrl, vercelMcpClientMetadata } from "../lib/vercelMcpOAuth";

const client = vercelMcpClientMetadata("https://app.example.com");
assert.equal(client.client_id, "https://app.example.com/api/vercel/mcp/client");
assert.equal(client.token_endpoint_auth_method, "none");
assert.deepEqual(client.redirect_uris, ["https://app.example.com/api/vercel/mcp/callback"]);
assert.equal(isVercelUrl("https://evil-vercel.com/token"), false);
assert.equal(isVercelUrl("http://vercel.com/token"), false);
assert.equal(parseAuthorizationServer({ authorization_endpoint: "https://vercel.com/a", token_endpoint: "https://example.com/t" }), null);
const server = parseAuthorizationServer({ authorization_endpoint: "https://vercel.com/a", token_endpoint: "https://api.vercel.com/t", scopes_supported: ["offline_access"] })!;
const url = new URL(vercelMcpAuthorizationUrl(server, { siteUrl: "https://app.example.com", state: "s", challenge: "c" }));
assert.equal(url.searchParams.get("client_id"), client.client_id);
assert.equal(url.searchParams.get("code_challenge_method"), "S256");
assert.equal(url.searchParams.get("scope"), "offline_access");
assert.equal(url.searchParams.get("resource"), "https://mcp.vercel.com");
console.log("Vercel MCP OAuth checks passed.");
