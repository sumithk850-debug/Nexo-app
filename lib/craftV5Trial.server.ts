import "server-only";

import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

export const CRAFT_V5_TRIAL_DURATION_MS = 48 * 60 * 60 * 1000;
export interface CraftV5Trial {
  userId: string;
  startedAt: string;
  expiresAt: string;
  active: boolean;
  remainingMs: number;
}

function mapTrial(row: { user_id: string; started_at: string; expires_at: string }): CraftV5Trial {
  const remainingMs = Math.max(0, new Date(row.expires_at).getTime() - Date.now());
  return {
    userId: row.user_id,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
    active: remainingMs > 0,
    remainingMs,
  };
}

export async function getCraftV5Trial(userId: string): Promise<CraftV5Trial | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("craft_v5_trials")
    .select("user_id, started_at, expires_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Could not read Craft V5 trial: ${error.message}`);
  return data ? mapTrial(data) : null;
}

/** Starts a trial exactly once; the database primary key handles concurrent first entries. */
export async function startCraftV5Trial(userId: string): Promise<CraftV5Trial> {
  const existing = await getCraftV5Trial(userId);
  if (existing) return existing;

  const startedAt = new Date();
  const expiresAt = new Date(startedAt.getTime() + CRAFT_V5_TRIAL_DURATION_MS);
  const { error } = await getSupabaseAdmin().from("craft_v5_trials").insert({
    user_id: userId,
    started_at: startedAt.toISOString(),
    expires_at: expiresAt.toISOString(),
  });
  if (error && error.code !== "23505") throw new Error(`Could not start Craft V5 trial: ${error.message}`);

  const trial = await getCraftV5Trial(userId);
  if (!trial) throw new Error("Craft V5 trial could not be confirmed.");
  return trial;
}

export async function requireActiveCraftV5Trial(userId: string): Promise<CraftV5Trial> {
  const trial = await getCraftV5Trial(userId);
  if (!trial || !trial.active) throw new Error("Craft V5 trial is not active.");
  return trial;
}

/**
 * Craft V5 remains available after the launch window once activated.
 * All Craft V5 and Coder token usage is enforced by the shared Coder quota
 * in the unified provider-usage ledger.
 */
export async function requireCraftV5Access(userId: string): Promise<CraftV5Trial> {
  const trial = await getCraftV5Trial(userId);
  if (!trial) throw new Error("Craft V5 has not been activated for this account.");
  return trial;
}
