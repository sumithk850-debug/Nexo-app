import "server-only";

import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { getWikipediaEnabled } from "@/lib/wikipediaGate.server";
import { getBrowserExtensionEnabled } from "@/lib/browserExtensionGate.server";
import {
  formatLiveCapabilitySnapshot,
  type LiveCapabilityStatus,
  type OAuthConnectionState,
} from "@/lib/skillManifest";

function oauthStateFromRow(
  row: { access_token_expires_at?: string | null; refresh_token?: string | null } | null,
): OAuthConnectionState {
  if (!row) return "disconnected";
  const expiresAt = row.access_token_expires_at ? new Date(row.access_token_expires_at).getTime() : NaN;
  const isExpired = Number.isFinite(expiresAt) && expiresAt <= Date.now();
  if (isExpired && !row.refresh_token) return "expired";
  return "connected";
}

function guestStatus(): LiveCapabilityStatus {
  return {
    signedIn: false,
    environmentAccess: false,
    github: { connected: false, hasAppInstallation: false, selectedRepo: null, state: "disconnected" },
    vercel: { state: "disconnected", username: null },
    supabase: { state: "disconnected", username: null },
    wikipedia: { enabled: false },
    craftV5: { state: "not_started" },
    browserAutomation: { enabled: true, connected: false, deviceLabel: null },
  };
}

/**
 * Fast, read-only database snapshot of what integrations and features are ready
 * right now for the signed-in user. Never selects or exposes raw tokens/secrets
 * and never performs external OAuth network calls inside /api/chat.
 */
export async function getLiveCapabilityStatus(
  userId: string | undefined,
): Promise<LiveCapabilityStatus> {
  if (!userId) return guestStatus();

  const admin = getSupabaseAdmin();
  const [settingsRes, githubRes, vercelRes, supabaseRes, trialRes, browserRes, wikiRes, browserEnabledRes] =
    await Promise.allSettled([
      admin
        .from("user_settings")
        .select("environment_access_enabled")
        .eq("user_id", userId)
        .maybeSingle(),
      admin
        .from("github_connections")
        .select("selected_repo, installation_id, access_token")
        .eq("user_id", userId)
        .maybeSingle(),
      admin
        .from("vercel_connections")
        .select("vercel_username, access_token_expires_at, refresh_token")
        .eq("user_id", userId)
        .maybeSingle(),
      admin
        .from("supabase_connections")
        .select("supabase_username, access_token_expires_at, refresh_token")
        .eq("user_id", userId)
        .maybeSingle(),
      admin
        .from("craft_v5_trials")
        .select("expires_at")
        .eq("user_id", userId)
        .maybeSingle(),
      admin
        .from("browser_connections")
        .select("device_label, revoked_at")
        .eq("user_id", userId)
        .maybeSingle(),
      getWikipediaEnabled(userId),
      getBrowserExtensionEnabled(userId),
    ]);

  const environmentAccess =
    settingsRes.status === "fulfilled" && !settingsRes.value.error
      ? settingsRes.value.data?.environment_access_enabled === true
      : null;

  let github: LiveCapabilityStatus["github"] = {
    connected: false,
    hasAppInstallation: false,
    selectedRepo: null,
    state: "unknown",
  };
  if (githubRes.status === "fulfilled" && !githubRes.value.error) {
    const row = githubRes.value.data;
    const connected = Boolean(row && (row.installation_id || row.access_token));
    const selectedRepo =
      typeof row?.selected_repo === "string" && row.selected_repo.trim()
        ? row.selected_repo.trim().slice(0, 140)
        : null;
    github = {
      connected,
      hasAppInstallation: Boolean(row?.installation_id),
      selectedRepo,
      state: connected ? "connected" : "disconnected",
    };
  }

  let vercel: LiveCapabilityStatus["vercel"] = { state: "unknown", username: null };
  if (vercelRes.status === "fulfilled" && !vercelRes.value.error) {
    const row = vercelRes.value.data;
    vercel = {
      state: oauthStateFromRow(row),
      username: typeof row?.vercel_username === "string" && row.vercel_username.trim()
        ? row.vercel_username.trim().slice(0, 80)
        : null,
    };
  }

  let supabase: LiveCapabilityStatus["supabase"] = { state: "unknown", username: null };
  if (supabaseRes.status === "fulfilled" && !supabaseRes.value.error) {
    const row = supabaseRes.value.data;
    supabase = {
      state: oauthStateFromRow(row),
      username: typeof row?.supabase_username === "string" && row.supabase_username.trim()
        ? row.supabase_username.trim().slice(0, 80)
        : null,
    };
  }

  let craftV5: LiveCapabilityStatus["craftV5"] = { state: "unknown" };
  if (trialRes.status === "fulfilled" && !trialRes.value.error) {
    const row = trialRes.value.data;
    if (!row?.expires_at) {
      craftV5 = { state: "not_started" };
    } else {
      const remainingMs = new Date(row.expires_at).getTime() - Date.now();
      craftV5 = { state: Number.isFinite(remainingMs) && remainingMs > 0 ? "active" : "expired" };
    }
  }

  const browserExtensionEnabled =
    browserEnabledRes.status === "fulfilled" ? browserEnabledRes.value : null;
  let browserAutomation: LiveCapabilityStatus["browserAutomation"] = {
    enabled: browserExtensionEnabled,
    connected: null,
    deviceLabel: null,
  };
  if (browserRes.status === "fulfilled" && !browserRes.value.error) {
    const row = browserRes.value.data;
    const connected = Boolean(row && !row.revoked_at);
    browserAutomation = {
      enabled: browserExtensionEnabled,
      connected,
      deviceLabel:
        connected && typeof row?.device_label === "string" && row.device_label.trim()
          ? row.device_label.trim().slice(0, 80)
          : null,
    };
  }

  const wikipediaEnabled = wikiRes.status === "fulfilled" ? wikiRes.value : null;

  return {
    signedIn: true,
    environmentAccess,
    github,
    vercel,
    supabase,
    wikipedia: { enabled: wikipediaEnabled },
    craftV5,
    browserAutomation,
  };
}

/** Builds the live capability status block for the capability guide tool. */
export async function buildLiveCapabilityContext(userId: string | undefined): Promise<string> {
  try {
    const status = await getLiveCapabilityStatus(userId);
    return formatLiveCapabilitySnapshot(status);
  } catch {
    return "";
  }
}
