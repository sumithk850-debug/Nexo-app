import { NextRequest, NextResponse } from "next/server";
import { verifyOAuthState } from "@/lib/oauthState.server";
import { getPublicSiteUrl } from "@/lib/siteUrl.server";
import { vercelPkceCookieOptions } from "@/lib/vercelOAuth.server";
import { connectVercelMcp } from "@/lib/vercelMcp.server";
import { VERCEL_MCP_PKCE_COOKIE } from "@/lib/vercelMcpOAuth";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const site = new URL(getPublicSiteUrl());
  const back = (params: Record<string, string>) => {
    const url = new URL("/", site.origin);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const response = NextResponse.redirect(url);
    response.cookies.set(VERCEL_MCP_PKCE_COOKIE, "", { ...vercelPkceCookieOptions(site.protocol === "https:"), maxAge: 0 });
    return response;
  };
  if (req.nextUrl.searchParams.get("error")) return back({ vercel: "error", reason: "provider_denied" });
  const code = req.nextUrl.searchParams.get("code");
  const userId = verifyOAuthState(req.nextUrl.searchParams.get("state"), "vercel-mcp");
  const verifier = req.cookies.get(VERCEL_MCP_PKCE_COOKIE)?.value;
  if (!code || !userId) return back({ vercel: "error", reason: "invalid_state" });
  if (!verifier) return back({ vercel: "error", reason: "missing_pkce_verifier" });
  try {
    const result = await connectVercelMcp(userId, code, verifier);
    if (result !== "ok") return back({ vercel: "error", reason: result === "save_failed" ? "save_failed" : "mcp_token_failed" });
    return back({ vercel: "connected", user: "Vercel MCP" });
  } catch {
    return back({ vercel: "error", reason: "unexpected" });
  }
}
