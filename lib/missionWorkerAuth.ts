import { createHmac, timingSafeEqual } from "node:crypto";

const WORKER_KEY_CONTEXT = "kyvorix-mission-worker-key-v1";

function safeEqual(left: string, right: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  const leftBytes = Buffer.from(left, "hex");
  const rightBytes = Buffer.from(right, "hex");
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

/**
 * Derives a purpose-scoped worker key from the service-role secret shared by
 * the Supabase Edge Function and the Vercel server runtime. This avoids
 * coupling the worker to two independently managed CRON_SECRET values.
 */
export function createMissionWorkerSignature(timestamp: string, body: string, serviceRoleKey: string): string {
  const derivedKey = createHmac("sha256", serviceRoleKey).update(WORKER_KEY_CONTEXT).digest("hex");
  return createHmac("sha256", derivedKey).update(`${timestamp}.${body}`).digest("hex");
}

export function verifyMissionWorkerSignature(
  timestamp: string,
  body: string,
  signature: string,
  serviceRoleKey: string,
): boolean {
  if (!/^\d{10}$/.test(timestamp) || !signature || !serviceRoleKey) return false;
  const expected = createMissionWorkerSignature(timestamp, body, serviceRoleKey);
  return safeEqual(expected, signature);
}
