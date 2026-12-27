import { timingSafeEqual } from "node:crypto";
import { NextRequest } from "next/server";
import { refreshTodayNews } from "@/lib/news.server";

export const runtime = "nodejs";
export const maxDuration = 60;

function isAuthorizedCron(authorization: string | null, secret: string | undefined): boolean {
  if (!secret || !authorization) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(authorization);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

async function runRefresh(request: NextRequest) {
  if (!isAuthorizedCron(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return Response.json({ error: "Unauthorized refresh request." }, { status: 401 });
  }

  try {
    const edition = await refreshTodayNews(true);
    return Response.json({ success: true, editionDate: edition.editionDate, articles: edition.articles.length });
  } catch (error) {
    console.error("[news] scheduled refresh failed", error);
    return Response.json({ error: "News refresh failed." }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return runRefresh(request);
}

export async function POST(request: NextRequest) {
  return runRefresh(request);
}
