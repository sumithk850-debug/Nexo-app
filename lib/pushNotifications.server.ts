import "server-only";

import webpush from "web-push";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

/**
 * Sends one Web Push message per finished command job.
 * The payload carries only a fixed sentence and a link to the chat run:
 * never code, tokens, logs or approval state.
 * Never throws: a failed push must not change the job's stored status.
 */

export type PushJobOutcome = "completed" | "failed" | "cancelled" | "timed_out";

const TERMINAL: PushJobOutcome[] = ["completed", "failed", "cancelled", "timed_out"];

export function isPushTerminalStatus(status: unknown): status is PushJobOutcome {
  return typeof status === "string" && (TERMINAL as string[]).includes(status);
}

export function buildJobPushPayload(jobId: string, outcome: PushJobOutcome): { title: string; body: string; url: string; tag: string } {
  const safeId = /^[0-9a-f-]{36}$/i.test(jobId) ? jobId : "";
  const ok = outcome === "completed";
  return {
    title: "KYVORIX",
    body: ok ? "✅ KYVORIX: screenshots ready · tap to open" : "⚠️ KYVORIX: run needs attention · tap to open",
    url: safeId ? `/?job=${safeId}` : "/",
    tag: `kyvorix-job-${safeId || "run"}`,
  };
}

let configured = false;
function configureVapid(): boolean {
  if (configured) return true;
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || "mailto:admin@kyvorix.app";
  if (!publicKey || !privateKey) return false;
  webpush.setVapidDetails(subject, publicKey, privateKey);
  configured = true;
  return true;
}

export async function sendJobFinishedPush(userId: string, jobId: string, outcome: PushJobOutcome): Promise<number> {
  try {
    if (!configureVapid()) return 0;
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("user_id", userId);
    if (error || !Array.isArray(data) || data.length === 0) return 0;

    const payload = JSON.stringify(buildJobPushPayload(jobId, outcome));
    let delivered = 0;
    await Promise.all(data.map(async (row: any) => {
      try {
        await webpush.sendNotification(
          { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
          payload,
          { TTL: 3600, urgency: "normal" },
        );
        delivered += 1;
        await admin.from("push_subscriptions").update({ last_used_at: new Date().toISOString() }).eq("id", row.id);
      } catch (err: any) {
        // 404/410: the browser dropped this subscription; remove it so we stop sending to it.
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          await admin.from("push_subscriptions").delete().eq("id", row.id);
        }
      }
    }));
    return delivered;
  } catch {
    return 0;
  }
}
