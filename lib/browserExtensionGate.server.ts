import "server-only";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

const DEFAULT_ENABLED = true;
const FAIL_SAFE_ENABLED = false;
const USER_METADATA_KEY = "nexoBrowserExtensionEnabled";

function parseEnabled(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

export async function getBrowserExtensionEnabled(userId: string): Promise<boolean> {
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin.auth.admin.getUserById(userId);
    if (error || !data.user) return FAIL_SAFE_ENABLED;
    return parseEnabled(data.user.user_metadata?.[USER_METADATA_KEY]) ?? DEFAULT_ENABLED;
  } catch {
    return FAIL_SAFE_ENABLED;
  }
}

export async function setBrowserExtensionEnabled(userId: string, enabled: boolean): Promise<boolean> {
  const admin = getSupabaseAdmin();
  const { data: existing, error: readError } = await admin.auth.admin.getUserById(userId);
  if (readError || !existing.user) throw new Error("User could not be verified.");
  const metadata = {
    ...(existing.user.user_metadata ?? {}),
    [USER_METADATA_KEY]: enabled,
  };
  const { error } = await admin.auth.admin.updateUserById(userId, { user_metadata: metadata });
  if (error) throw new Error("Browser extension preference could not be saved.");
  return enabled;
}
