import { getPublicSiteUrl } from "@/lib/siteUrl.server";
import { vercelMcpClientMetadata } from "@/lib/vercelMcpOAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public by design: Vercel reads this to learn who is asking the user for access. */
export function GET() {
  return Response.json(vercelMcpClientMetadata(getPublicSiteUrl()), { headers: { "Cache-Control": "public, max-age=300" } });
}
