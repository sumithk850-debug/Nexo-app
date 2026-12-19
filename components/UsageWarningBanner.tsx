"use client";

import { AlertTriangle, Clock3 } from "lucide-react";
import {
  formatLocalResetTime,
  formatResetCountdown,
  type CreditsUsageSnapshot,
  type PoolQuotaState,
} from "@/lib/useQuotaStatus";

interface Props {
  activePool?: PoolQuotaState | null;
  usage?: CreditsUsageSnapshot | null;
  nowMs?: number;
}

export function UsageWarningBanner({ activePool, usage, nowMs }: Props) {
  const fallbackPool = usage
    ? ([
        { label: "Free", used: usage.used, reserved: usage.reserved, limit: usage.limit },
        { label: "Coder", used: usage.coder, reserved: usage.coderReserved, limit: usage.coderLimit },
        { label: "Max", used: usage.max, reserved: usage.maxReserved, limit: usage.maxLimit },
      ]
        .filter((quota) => quota.limit > 0)
        .sort((a, b) => (b.used + b.reserved) / b.limit - (a.used + a.reserved) / a.limit)[0] ?? null)
    : null;

  const pct = activePool
    ? activePool.percent
    : fallbackPool
      ? Math.min(100, Math.floor(((fallbackPool.used + fallbackPool.reserved) / fallbackPool.limit) * 100))
      : 0;

  const label = activePool?.label ?? fallbackPool?.label ?? "Free";
  const resetIso = activePool?.resetAt ?? usage?.resetAt ?? null;

  // At 100%, the inline lock inside ChatInput owns the UI so mobile stays uncluttered.
  if (pct < 90 || pct >= 100) return null;

  const threshold = 90 + Math.floor((pct - 90) / 2) * 2;
  const resetLabel = formatLocalResetTime(resetIso);
  const countdown = formatResetCountdown(resetIso, nowMs);

  return (
    <div
      role="status"
      aria-live="polite"
      className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 py-1.5 text-[11px] text-amber-100 backdrop-blur-xl"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 text-amber-300" aria-hidden="true" />
        <span className="truncate">
          <strong className="font-semibold tracking-wide">{threshold}% used</strong>
          <span className="ml-1.5 text-amber-100/80">{label} Credits allowance nearly full.</span>
        </span>
      </span>
      <span className="flex flex-shrink-0 items-center gap-1 whitespace-nowrap text-[10px] text-amber-100/80">
        <Clock3 className="h-3 w-3" aria-hidden="true" />
        <span>
          {resetIso ? resetLabel : "5-hour reset after exhaustion"}
          {countdown ? ` · ${countdown}` : ""}
        </span>
      </span>
    </div>
  );
}
