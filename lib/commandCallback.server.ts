import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { MAX_IMAGES_PER_JOB, validateRunnerImage, type ValidRunnerImage } from "@/lib/commandImages";
import { storeJobImages } from "@/lib/commandImages.server";
import { redactSecrets } from "./redact";

export const LOG_TAIL_MAX_CHARS = 60_000;
const MAX_EVENTS = 40;
const MAX_STEPS = 40;
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** The runner stops being trusted this long after the job was queued (the hard run limit plus slack). */
const CALLBACK_WINDOW_MS = 5 * 60 * 60 * 1000;

export type RunnerStep = { name: string; status: string; conclusion: string | null; command?: string; startedAt?: string; endedAt?: string };

export type CallbackResult = { ok: true } | { ok: false; status: number; error: string };

function hashToken(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

/**
 * Applies one batch of live events from the runner: output text is appended to the job's log tail and
 * step events update its progress list. The runner proves itself with the job's one-time token.
 */
export async function applyRunnerEvents(input: { jobId: unknown; token: string; events: unknown }): Promise<CallbackResult> {
  if (typeof input.jobId !== "string" || !JOB_ID.test(input.jobId)) return { ok: false, status: 400, error: "Invalid job." };
  if (!input.token || input.token.length > 200) return { ok: false, status: 401, error: "Unauthorized." };
  if (!Array.isArray(input.events) || input.events.length === 0 || input.events.length > MAX_EVENTS) return { ok: false, status: 400, error: "Invalid events." };

  const admin = getSupabaseAdmin();
  const { data: job, error } = await admin
    .from("command_execution_jobs")
    .select("id,user_id,status,callback_hash,log_tail,progress,created_at")
    .eq("id", input.jobId)
    .maybeSingle();
  if (error) return { ok: false, status: 503, error: "Could not record output." };
  // Same answer for "no such job" and "wrong token" so job ids cannot be probed.
  const expected = typeof job?.callback_hash === "string" && /^[0-9a-f]{64}$/.test(job.callback_hash) ? Buffer.from(job.callback_hash, "hex") : null;
  const supplied = hashToken(input.token);
  if (!job || !expected || expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return { ok: false, status: 401, error: "Unauthorized." };
  if (Date.now() - Date.parse(job.created_at) > CALLBACK_WINDOW_MS || job.status === "cancelled") return { ok: false, status: 410, error: "This job no longer accepts output." };

  let tail = typeof job.log_tail === "string" ? job.log_tail : "";
  const progress: RunnerStep[] = Array.isArray(job.progress) ? [...job.progress] : [];
  const images: ValidRunnerImage[] = [];
  for (const raw of input.events) {
    if (!raw || typeof raw !== "object") continue;
    const event = raw as Record<string, unknown>;
    if (event.type === "image") {
      const image = images.length < MAX_IMAGES_PER_JOB ? validateRunnerImage(event) : null;
      if (image) images.push(image);
    } else if (event.type === "log" && typeof event.text === "string" && event.text.length <= 8_000) {
      tail += redactSecrets(event.text).replace(/\u0000/g, "");
    } else if (event.type === "step" && typeof event.name === "string" && event.name.length > 0) {
      const status = event.status === "completed" ? "completed" : "in_progress";
      const conclusion = event.conclusion === "success" || event.conclusion === "failure" || event.conclusion === "skipped" ? event.conclusion : null;
      const step: RunnerStep = {
        name: event.name.slice(0, 120),
        status,
        conclusion,
        ...(typeof event.command === "string" && event.command ? { command: redactSecrets(event.command).slice(0, 4_000) } : {}),
      };
      const index = progress.findIndex((item) => item.name === step.name);
      // Times are the server's, so a step's duration can be shown.
      const now = new Date().toISOString();
      const timed = { ...step, startedAt: progress[index]?.startedAt ?? now, ...(status === "completed" ? { endedAt: progress[index]?.endedAt ?? now } : {}) };
      if (index >= 0) progress[index] = { ...progress[index], ...timed };
      else if (progress.length < MAX_STEPS) progress.push(timed);
    }
  }
  if (tail.length > LOG_TAIL_MAX_CHARS) tail = tail.slice(tail.length - LOG_TAIL_MAX_CHARS);

  const { error: updateError } = await admin
    .from("command_execution_jobs")
    .update({ log_tail: tail, progress, updated_at: new Date().toISOString() })
    .eq("id", job.id);
  if (updateError) return { ok: false, status: 503, error: "Could not record output." };
  if (images.length > 0 && typeof job.user_id === "string") {
    // Pictures are best-effort like the live output: a storage problem never fails the run.
    await storeJobImages(admin, { jobId: job.id, userId: job.user_id, images }).catch((error) => console.warn("[command-callback:images]", error instanceof Error ? error.message : "unknown"));
  }
  return { ok: true };
}
