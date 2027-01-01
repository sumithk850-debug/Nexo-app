import { NextRequest, NextResponse } from "next/server";
import { createOAuthState } from "@/lib/oauthState.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getPublicSiteUrl } from "@/lib/siteUrl.server";
import { createVercelPkce, vercelPkceCookieOptions } from "@/lib/vercelOAuth.server";
import { discoverVercelAuthorizationServer } from "@/lib/vercelMcp.server";
import { VERCEL_MCP_PKCE_COOKIE, vercelMcpAuthorizationUrl } from "@/lib/vercelMcpOAuth";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const verified = await requireVerifiedUser(req);
  if (verified.response) return verified.response;
  const server = await discoverVercelAuthorizationServer();
  if (!server) return NextResponse.json({ error: "Vercel MCP sign-in could not be reached. Please try again." }, { status: 502 });
  const { codeVerifier, codeChallenge } = createVercelPkce();
  const response = NextResponse.json({
    authorizationUrl: vercelMcpAuthorizationUrl(server, { siteUrl: getPublicSiteUrl(), state: createOAuthState(verified.user.id, "vercel-mcp"), challenge: codeChallenge }),
  });
  response.cookies.set(VERCEL_MCP_PKCE_COOKIE, codeVerifier, vercelPkceCookieOptions(req.nextUrl.protocol === "https:"));
  return response;
}
