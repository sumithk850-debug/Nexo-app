// KYVORIX AI — second quota dimension for guests (audit finding: a guest could rotate the browser session id forever).
// The network address is hashed with a server secret plus the day, so no IP is stored and the key changes daily.
// The result is UUID-shaped so it fits a text or uuid `session_id` column. Pure and dependency-free except node:crypto.

import { createHmac } from "node:crypto";

/** Guests behind one shared network (school, mobile CGNAT) get a larger shared allowance than a single session. */
export const GUEST_NETWORK_LIMIT_MULTIPLIER = 4;

export function getClientIp(headers: { get(name: string): string | null }): string | null {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const candidate = forwarded || headers.get("x-real-ip")?.trim() || "";
  return /^[0-9a-fA-F:.]{3,45}$/.test(candidate) ? candidate.toLowerCase() : null;
}

export function guestNetworkKey(ip: string | null, day: string, secret: string): string | null {
  if (!ip || !secret) return null;
  const hex = createHmac("sha256", secret).update(`guest-network:${day}:${ip}`).digest("hex");
  const variant = "89ab"[parseInt(hex[16], 16) % 4];
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
