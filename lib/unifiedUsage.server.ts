import "server-only";

import { createHash } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

import { CODER_DAILY_TOKEN_LIMIT, FREE_DAILY_TOKEN_LIMIT } from "@/lib/intelligenceQuota";

export type IntelligenceMode = "low" | "medium" | "light" | "max" | "coder";
export { FREE_DAILY_TOKEN_LIMIT } from "@/lib/intelligenceQuota";

export interface UsageReservation {
  id: string;
  ownerKey: string;
  mode: IntelligenceMode;
  reservedTokens: number;
  usedTokens: number;
  remainingTokens: number;
  resetAt: string | null;
}

function buildOwnerKey(userId: string | null, sessionId: string): string {
  if (userId) return `user:${userId}`;
  const sessionHash = createHash("sha256").update(sessionId).digest("hex");
  return `guest:${sessionHash}`;
}

export async function reserveIntelligenceTokens(input: {
  userId: string | null;
  sessionId: string;
  mode: IntelligenceMode;
  reservedTokens: number;
  dailyLimit?: number;
}): Promise<{ allowed: boolean; reservation?: UsageReservation; remainingTokens: number; resetAt: string | null }> {
  const supabase = getSupabaseAdmin();
  const ownerKey = buildOwnerKey(input.userId, input.sessionId);
  if (input.userId) {
    const guestOwnerKey = buildOwnerKey(null, input.sessionId);
    const { error: freeClaimError } = await supabase.rpc("kyvorix_claim_guest_free_ai_quota", {
      p_guest_owner_key: guestOwnerKey,
      p_user_id: input.userId,
      p_session_id: input.sessionId,
    });
    if (freeClaimError) throw new Error(`Unable to transfer guest Free quota: ${freeClaimError.message}`);
    const { error: claimError } = await supabase.rpc("kyvorix_claim_guest_ai_usage", {
      p_guest_owner_key: guestOwnerKey,
      p_user_id: input.userId,
      p_session_id: input.sessionId,
    });
    if (claimError) throw new Error(`Unable to transfer guest token usage: ${claimError.message}`);
  }
  const dailyLimit = input.mode === "max" ? input.dailyLimit : input.mode === "coder" ? CODER_DAILY_TOKEN_LIMIT : FREE_DAILY_TOKEN_LIMIT;
  if (!dailyLimit || dailyLimit <= 0) throw new Error("A verified paid-plan token allowance is required for Max mode.");
  const reservedTokens = Math.max(1, Math.ceil(input.reservedTokens));
  const { data, error } = await supabase.rpc(
    input.mode === "low" || input.mode === "medium" || input.mode === "light" ? "kyvorix_reserve_free_ai_tokens" : "kyvorix_reserve_ai_tokens",
    {
      p_owner_key: ownerKey,
      p_user_id: input.userId,
      p_session_id: input.sessionId,
      p_mode: input.mode,
      p_reserved_tokens: reservedTokens,
      p_daily_limit: dailyLimit,
    },
  );
  if (error) throw new Error(`Unable to reserve daily AI tokens: ${error.message}`);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new Error("The daily token reservation returned no result.");
  const reservation = row.reservation_id ? {
    id: String(row.reservation_id),
    ownerKey,
    mode: input.mode,
    reservedTokens,
    usedTokens: Number(row.used_tokens ?? 0),
    remainingTokens: Number(row.remaining_tokens ?? 0),
    resetAt: row.reset_at ? String(row.reset_at) : null,
  } satisfies UsageReservation : undefined;
  return {
    allowed: Boolean(row.allowed),
    reservation,
    remainingTokens: Number(row.remaining_tokens ?? 0),
    resetAt: row.reset_at ? String(row.reset_at) : null,
  };
}

export async function finalizeIntelligenceTokens(
  reservationId: string,
  actualTokens: number,
  release = false,
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const normalizedActual = Math.max(0, Math.ceil(actualTokens));
  const shouldRelease = release || normalizedActual === 0;
  if (!shouldRelease) {
    const { data: staged, error: stageError } = await supabase.rpc("kyvorix_stage_ai_token_usage", {
      p_reservation_id: reservationId,
      p_actual_tokens: normalizedActual,
    });
    if (stageError || staged !== true) {
      console.warn("[usage] Skipping durable stage; proceeding directly to finalize:", stageError?.message ?? "not stageable");
    }
  }
  const { error } = await supabase.rpc("kyvorix_finalize_ai_tokens", {
    p_reservation_id: reservationId,
    p_actual_tokens: normalizedActual,
    p_release: shouldRelease,
  });
  if (error) throw new Error(`Unable to finalize daily AI token usage; staged usage will be recovered: ${error.message}`);
}

export async function getIntelligenceUsage(userId: string | null, sessionId: string) {
  const supabase = getSupabaseAdmin();
  const ownerKey = buildOwnerKey(userId, sessionId);
  if (userId) {
    const guestOwnerKey = buildOwnerKey(null, sessionId);
    const { error: freeClaimError } = await supabase.rpc("kyvorix_claim_guest_free_ai_quota", {
      p_guest_owner_key: guestOwnerKey,
      p_user_id: userId,
      p_session_id: sessionId,
    });
    if (freeClaimError) throw new Error(`Unable to transfer guest Free quota: ${freeClaimError.message}`);
    const { error: claimError } = await supabase.rpc("kyvorix_claim_guest_ai_usage", {
      p_guest_owner_key: guestOwnerKey,
      p_user_id: userId,
      p_session_id: sessionId,
    });
    if (claimError) throw new Error(`Unable to transfer guest token usage: ${claimError.message}`);
  }
  const today = new Date().toISOString().slice(0, 10);

  // Expire abandoned reservations before presenting quota or allowing a new turn.
  const { error: expiryError } = await supabase.rpc("kyvorix_expire_ai_token_reservations", {
    p_owner_key: ownerKey,
    p_batch_size: 500,
  });
  if (expiryError) throw new Error(`Unable to recover expired token reservations: ${expiryError.message}`);

  const { error: freeRefreshError } = await supabase.rpc("kyvorix_refresh_free_ai_quota", {
    p_owner_key: ownerKey,
  });
  if (freeRefreshError) throw new Error(`Unable to refresh rolling Free quota: ${freeRefreshError.message}`);

  const [{ data, error }, { data: freeState, error: freeStateError }, { data: activeReservations, error: reservationError }] = await Promise.all([
    supabase
      .from("kyvorix_daily_ai_usage")
      .select("max_tokens,coder_tokens,request_count,usage_date")
      .eq("owner_key", ownerKey)
      .eq("usage_date", today)
      .maybeSingle(),
    supabase
      .from("kyvorix_free_ai_quota_state")
      .select("low_tokens,medium_tokens,light_tokens,reserved_low_tokens,reserved_medium_tokens,reserved_light_tokens,reset_at")
      .eq("owner_key", ownerKey)
      .maybeSingle(),
    supabase
      .from("kyvorix_ai_usage_reservations")
      .select("mode,reserved_tokens")
      .eq("owner_key", ownerKey)
      .eq("usage_date", today)
      .eq("status", "reserved")
      .is("free_window_id", null),
  ]);
  if (error) throw new Error(`Unable to read daily AI usage: ${error.message}`);
  if (freeStateError) throw new Error(`Unable to read rolling Free quota: ${freeStateError.message}`);
  if (reservationError) throw new Error(`Unable to read active token reservations: ${reservationError.message}`);

  const dailyResetAt = new Date(Date.UTC(
    Number(today.slice(0, 4)),
    Number(today.slice(5, 7)) - 1,
    Number(today.slice(8, 10)) + 1,
  )).toISOString();
  const low = Number(freeState?.low_tokens ?? 0);
  const medium = Number(freeState?.medium_tokens ?? 0);
  const light = Number(freeState?.light_tokens ?? 0);
  const max = Number(data?.max_tokens ?? 0);
  const coder = Number(data?.coder_tokens ?? 0);
  const lowReserved = Number(freeState?.reserved_low_tokens ?? 0);
  const mediumReserved = Number(freeState?.reserved_medium_tokens ?? 0);
  const lightReserved = Number(freeState?.reserved_light_tokens ?? 0);
  const maxReserved = (activeReservations ?? []).filter((row) => row.mode === "max").reduce((sum, row) => sum + Number(row.reserved_tokens ?? 0), 0);
  const coderReserved = (activeReservations ?? []).filter((row) => row.mode === "coder").reduce((sum, row) => sum + Number(row.reserved_tokens ?? 0), 0);
  const reserved = lowReserved + mediumReserved + lightReserved;
  const used = low + medium + light;
  return {
    date: today,
    low,
    medium,
    light,
    max,
    lowReserved,
    mediumReserved,
    lightReserved,
    maxReserved,
    coder,
    coderReserved,
    coderRemaining: Math.max(0, CODER_DAILY_TOKEN_LIMIT - coder - coderReserved),
    used,
    reserved,
    remaining: Math.max(0, FREE_DAILY_TOKEN_LIMIT - used - reserved),
    limit: FREE_DAILY_TOKEN_LIMIT,
    requestCount: Number(data?.request_count ?? 0),
    resetAt: freeState?.reset_at ? String(freeState.reset_at) : null,
    coderResetAt: dailyResetAt,
    maxResetAt: dailyResetAt,
  };
}
