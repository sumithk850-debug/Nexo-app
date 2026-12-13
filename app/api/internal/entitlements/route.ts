import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

export const runtime = "nodejs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVENT_PATTERN = /^[A-Za-z0-9:_-]{8,160}$/;

function safeHexEqual(expected: string, supplied: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(supplied)) return false;
  const left = Buffer.from(expected, "hex");
  const right = Buffer.from(supplied, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "Entitlement receiver is not configured." }, { status: 503 });

  const timestamp = request.headers.get("x-kyvorix-entitlement-timestamp") ?? "";
  const signature = request.headers.get("x-kyvorix-entitlement-signature") ?? "";
  const numericTimestamp = /^\d{10}$/.test(timestamp) ? Number(timestamp) : 0;
  const timestampFresh = numericTimestamp > 0 &&
    Math.abs(Math.floor(Date.now() / 1000) - numericTimestamp) <= 300;
  if (!timestampFresh) return NextResponse.json({ error: "Invalid or expired entitlement request." }, { status: 401 });

  const rawBody = await request.text();
  if (!rawBody || rawBody.length > 4096) {
    return NextResponse.json({ error: "Invalid entitlement request body." }, { status: 400 });
  }
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  if (!safeHexEqual(expected, signature)) {
    return NextResponse.json({ error: "Invalid entitlement signature." }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid entitlement JSON." }, { status: 400 });
  }
  if (!payload || typeof payload !== "object") {
    return NextResponse.json({ error: "Invalid entitlement payload." }, { status: 400 });
  }

  const body = payload as Record<string, unknown>;
  const eventId = typeof body.eventId === "string" ? body.eventId : "";
  const userId = typeof body.userId === "string" ? body.userId : "";
  const plan = typeof body.plan === "string" ? body.plan.trim().toLowerCase() : "";
  if (!EVENT_PATTERN.test(eventId) || !UUID_PATTERN.test(userId) || !["free", "pro", "ultra"].includes(plan)) {
    return NextResponse.json({ error: "Entitlement payload fields are invalid." }, { status: 400 });
  }

  const { data, error } = await getSupabaseAdmin().rpc("apply_kyvorix_plan_entitlement", {
    p_event_id: eventId,
    p_user_id: userId,
    p_plan: plan,
  });
  if (error) {
    console.error("[entitlements] Trusted plan synchronization failed:", error.message);
    return NextResponse.json({ error: "Plan synchronization is temporarily unavailable." }, { status: 503 });
  }

  return NextResponse.json({
    ok: true,
    processed: data === true,
    duplicate: data === false,
    plan,
  }, { headers: { "Cache-Control": "no-store" } });
}
