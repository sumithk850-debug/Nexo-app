import "server-only";

import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { MAX_IMAGES_PER_JOB, type JobImageInfo, type ValidRunnerImage } from "@/lib/commandImages";

type Admin = ReturnType<typeof getSupabaseAdmin>;
const RETENTION_DAYS = 7;
const INFO_COLUMNS = "seq,name,path,viewport,mime,width,height,bytes";

function toInfo(row: Record<string, any>): JobImageInfo {
  return { n: Number(row.seq), name: String(row.name), path: String(row.path), viewport: row.viewport, mime: row.mime, width: Number(row.width) || 0, height: Number(row.height) || 0, bytes: Number(row.bytes) || 0 };
}

/**
 * Stores validated runner pictures for a job: at most MAX_IMAGES_PER_JOB, numbered in arrival order.
 * Pictures older than a week are removed here, so no separate cleanup job is needed.
 */
export async function storeJobImages(admin: Admin, input: { jobId: string; userId: string; images: ValidRunnerImage[] }): Promise<{ stored: number }> {
  if (input.images.length === 0) return { stored: 0 };
  const { data: existing, error } = await admin.from("command_job_images").select("seq").eq("job_id", input.jobId);
  if (error) {
    console.warn("[command-images:read]", error.message);
    return { stored: 0 };
  }
  const used = new Set((existing ?? []).map((row: { seq: number }) => row.seq));
  let stored = 0;
  let seq = 0;
  for (const image of input.images) {
    while (used.has(seq)) seq += 1;
    if (seq >= MAX_IMAGES_PER_JOB) break;
    const { error: insertError } = await admin.from("command_job_images").insert({
      job_id: input.jobId,
      user_id: input.userId,
      seq,
      name: image.name,
      path: image.path,
      viewport: image.viewport,
      mime: image.mime,
      width: image.width,
      height: image.height,
      bytes: image.bytes,
      data: image.data,
    });
    if (insertError) {
      console.warn("[command-images:insert]", insertError.message);
      continue;
    }
    used.add(seq);
    stored += 1;
  }
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000).toISOString();
  await admin.from("command_job_images").delete().eq("user_id", input.userId).lt("created_at", cutoff).then(() => undefined, () => undefined);
  return { stored };
}

/** Picture list (no pixel data) for one of the user's jobs. Empty when the table does not exist yet. */
export async function listJobImages(admin: Admin, userId: string, jobId: string): Promise<JobImageInfo[]> {
  const { data, error } = await admin
    .from("command_job_images")
    .select(INFO_COLUMNS)
    .eq("user_id", userId)
    .eq("job_id", jobId)
    .order("seq", { ascending: true })
    .limit(MAX_IMAGES_PER_JOB);
  if (error || !data) return [];
  return (data as Array<Record<string, any>>).map(toInfo);
}

/** One picture with its bytes, only if it belongs to the user. */
export async function loadJobImage(admin: Admin, userId: string, jobId: string, n: number): Promise<(JobImageInfo & { data: string }) | null> {
  const { data, error } = await admin
    .from("command_job_images")
    .select(`${INFO_COLUMNS},data`)
    .eq("user_id", userId)
    .eq("job_id", jobId)
    .eq("seq", n)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as Record<string, any>;
  if (typeof row.data !== "string") return null;
  return { ...toInfo(row), data: row.data };
}
