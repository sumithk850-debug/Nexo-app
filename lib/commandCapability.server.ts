import "server-only";

import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

/**
 * A short, truthful status line for the system prompt, added only when the user
 * is asking to run (or asking whether KYVORIX can run) development tasks. It
 * lets the model answer "yes, and here is what is still needed" instead of
 * guessing, and never contains a token or any secret.
 */
export async function buildCommandCapabilityContext(userId: string | undefined): Promise<string> {
  if (!userId) {
    return "\n\nCOMMAND RUNNER STATUS FOR THIS USER: not signed in. Running development tasks requires signing in; tell the user that, and that KYVORIX can do it once they are signed in.";
  }
  try {
    const admin = getSupabaseAdmin();
    const [settings, connection] = await Promise.all([
      admin.from("user_settings").select("environment_access_enabled").eq("user_id", userId).maybeSingle(),
      admin.from("github_connections").select("selected_repo, installation_id, access_token").eq("user_id", userId).maybeSingle(),
    ]);
    if (settings.error || connection.error) return "";
    const environmentAccess = settings.data?.environment_access_enabled === true;
    const githubConnected = Boolean(connection.data && (connection.data.installation_id || connection.data.access_token));
    const selectedRepository = typeof connection.data?.selected_repo === "string" && connection.data.selected_repo
      ? connection.data.selected_repo
      : "none";
    const missing: string[] = [];
    if (!environmentAccess) missing.push("Environment Access is OFF (the user must turn it ON in Settings → Environment Access)");
    if (!githubConnected) missing.push("GitHub is not connected (the user must connect GitHub in Settings)");
    else if (selectedRepository === "none") missing.push("no repository is selected (the user must select one, or name a repository in the request)");
    return "\n\nCOMMAND RUNNER STATUS FOR THIS USER: Environment Access=" + (environmentAccess ? "ON" : "OFF")
      + ", GitHub=" + (githubConnected ? "connected" : "not connected")
      + ", selected repository=" + selectedRepository + "."
      + " Live browser automation=" + (environmentAccess && githubConnected ? "ON (no pairing or manual runner setup needed)" : "OFF") + "."
      + (missing.length > 0
        ? " Still needed before a run can start: " + missing.join("; ") + ". Say so plainly, still answer that KYVORIX CAN do this, and do not pretend anything ran."
        : " Everything needed is in place, so the user can ask for a run at any time.");
  } catch {
    return "";
  }
}
