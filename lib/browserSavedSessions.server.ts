import "server-only";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { decryptIntegrationToken, encryptIntegrationToken } from "@/lib/integrationToken.server";

const MAX_STATE_BYTES = 180_000;

export function safeOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 300) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Returns null gracefully if table is missing or no saved session exists. */
export async function getSavedLoginState(userId: string, url: string): Promise<string | null> {
  const origin = safeOrigin(url);
  if (!origin) return null;
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("browser_saved_sessions")
      .select("state_encrypted")
      .eq("user_id", userId)
      .eq("origin", origin)
      .maybeSingle();
    if (error || !data || typeof data.state_encrypted !== "string") return null;
    const decrypted = decryptIntegrationToken(data.state_encrypted);
    return decrypted && decrypted.length <= MAX_STATE_BYTES ? decrypted : null;
  } catch {
    return null;
  }
}

export async function saveLoginState(userId: string, url: string, storageStateJson: string): Promise<boolean> {
  const origin = safeOrigin(url);
  if (!origin || !storageStateJson || storageStateJson.length > MAX_STATE_BYTES) return false;
  try {
    const parsed = JSON.parse(storageStateJson) as { cookies?: unknown; origins?: unknown };
    if (!parsed || typeof parsed !== "object" || (!Array.isArray(parsed.cookies) && !Array.isArray(parsed.origins))) return false;
    const encrypted = encryptIntegrationToken(JSON.stringify({ cookies: parsed.cookies ?? [], origins: parsed.origins ?? [] }));
    const admin = getSupabaseAdmin();
    const { error } = await admin
      .from("browser_saved_sessions")
      .upsert({ user_id: userId, origin, state_encrypted: encrypted, updated_at: new Date().toISOString() }, { onConflict: "user_id,origin" });
    return !error;
  } catch {
    return false;
  }
}

export async function listSavedLoginOrigins(userId: string): Promise<{ available: boolean; origins: Array<{ origin: string; updatedAt: string }> }> {
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("browser_saved_sessions")
      .select("origin,updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(30);
    if (error) return { available: false, origins: [] };
    return {
      available: true,
      origins: (data ?? []).map((row) => ({ origin: String(row.origin), updatedAt: String(row.updated_at) })),
    };
  } catch {
    return { available: false, origins: [] };
  }
}

export async function deleteSavedLoginState(userId: string, rawOrigin: string): Promise<boolean> {
  const origin = safeOrigin(rawOrigin);
  if (!origin) return false;
  try {
    const admin = getSupabaseAdmin();
    const { error } = await admin
      .from("browser_saved_sessions")
      .delete()
      .eq("user_id", userId)
      .eq("origin", origin);
    return !error;
  } catch {
    return false;
  }
}
