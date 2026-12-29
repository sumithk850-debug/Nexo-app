import { NextRequest } from "next/server";
import { getDailyUsage } from "@/lib/rateLimits.server";
import { getIntelligenceUsage } from "@/lib/unifiedUsage.server";
import { isValidSessionId } from "@/lib/sessionValidation";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { CODER_DAILY_TOKEN_LIMIT, FREE_DAILY_TOKEN_LIMIT, getMaxDailyTokenLimit, tokensToCredits } from "@/lib/intelligenceQuota";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const sessionId = request.headers.get("x-session-id")?.trim() ?? "";
  const requestedUserId = request.headers.get("x-user-id")?.trim() ?? "";
  if (!isValidSessionId(sessionId)) {
    return Response.json({ error: "Invalid or missing session" }, { status: 401 });
  }

  let userId: string | null = null;
  let plan = "";
  if (requestedUserId) {
    const verified = await requireVerifiedUser(request, requestedUserId);
    if (verified.response) return verified.response;
    userId = verified.user.id;
    plan = String(verified.user.app_metadata?.plan ?? verified.user.app_metadata?.subscription_tier ?? "").toLowerCase();
  }

  try {
    const [usage, legacyUsage] = await Promise.all([
      getIntelligenceUsage(userId, sessionId),
      getDailyUsage(sessionId),
    ]);
    const creditUsage = {
      ...usage,
      low: tokensToCredits(usage.low),
      medium: tokensToCredits(usage.medium),
      light: tokensToCredits(usage.light),
      max: tokensToCredits(usage.max),
      lowReserved: tokensToCredits(usage.lowReserved),
      mediumReserved: tokensToCredits(usage.mediumReserved),
      lightReserved: tokensToCredits(usage.lightReserved),
      maxReserved: tokensToCredits(usage.maxReserved),
      coder: tokensToCredits(usage.coder),
      coderReserved: tokensToCredits(usage.coderReserved),
      coderRemaining: tokensToCredits(usage.coderRemaining),
      coderLimit: tokensToCredits(CODER_DAILY_TOKEN_LIMIT),
      maxLimit: tokensToCredits(getMaxDailyTokenLimit(plan)),
      used: tokensToCredits(usage.used),
      reserved: tokensToCredits(usage.reserved),
      remaining: tokensToCredits(usage.remaining),
      limit: tokensToCredits(FREE_DAILY_TOKEN_LIMIT),
    };
    return Response.json({
      usage: creditUsage,
      legacyActivity: {
        messageCount: legacyUsage?.messageCount ?? 0,
        coderCount: legacyUsage?.coderCount ?? 0,
        coderPausedUntil: legacyUsage?.coderPausedUntil ?? null,
      },
      plan,
      limits: {
        freeDailyCredits: tokensToCredits(FREE_DAILY_TOKEN_LIMIT),
        coderDailyCredits: tokensToCredits(CODER_DAILY_TOKEN_LIMIT),
        maxDailyCredits: tokensToCredits(getMaxDailyTokenLimit(plan)),
      },
    }, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Usage is temporarily unavailable." }, { status: 503 });
  }
}
