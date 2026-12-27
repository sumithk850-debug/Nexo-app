import { timingSafeEqual } from "node:crypto";
import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

export const runtime = "nodejs";
export const maxDuration = 30;

function isAuthorizedCron(authorization: string | null, secret: string | undefined): boolean {
  if (!secret || !authorization) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(authorization);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return Response.json({ error: "Unauthorized reservation cleanup request." }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("kyvorix_expire_ai_token_reservations", {
      p_owner_key: null,
      p_batch_size: 5000,
    });
    if (error) throw error;

    return Response.json({ success: true, recoveredReservations: Number(data ?? 0) }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[usage] Scheduled reservation recovery failed:", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Reservation recovery failed." }, { status: 500 });
  }
}
