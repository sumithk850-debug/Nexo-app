"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Clock3 } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

interface Props { sessionId: string; userId?: string; isStreaming?: boolean; }

export function UsageWarningBanner({ sessionId, userId, isStreaming }: Props) {
  const [usage, setUsage] = useState<{ used: number; reserved: number; limit: number; resetAt: string; coder: number; coderReserved: number; coderLimit: number; max: number; maxReserved: number; maxLimit: number } | null>(null);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const headers = new Headers({ "x-session-id": sessionId });
        if (userId) headers.set("x-user-id", userId);
        const response = await authenticatedFetch("/api/usage", { headers, cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json();
        if (active && payload.usage) setUsage(payload.usage);
      } catch {
        // Usage warnings are best-effort and must never interrupt chat.
      }
    };
    if (sessionId) {
      void refresh();
    }
    return () => { active = false; };
  }, [sessionId, userId, isStreaming]);

  if (!usage) return null;
  const quotas = [
    { label: "Free", used: usage.used, reserved: usage.reserved, limit: usage.limit },
    { label: "Coder", used: usage.coder, reserved: usage.coderReserved, limit: usage.coderLimit },
    { label: "Max", used: usage.max, reserved: usage.maxReserved, limit: usage.maxLimit },
  ].filter((quota) => quota.limit > 0);
  const activeQuota = quotas.sort((a, b) => ((b.used + b.reserved) / b.limit) - ((a.used + a.reserved) / a.limit))[0];
  if (!activeQuota) return null;
  const pct = Math.min(100, Math.floor(((activeQuota.used + activeQuota.reserved) / activeQuota.limit) * 100));
  if (pct < 90) return null;
  const threshold = pct >= 100 ? 100 : 90 + Math.floor((pct - 90) / 2) * 2;
  const exhausted = threshold === 100;
  const reset = new Date(usage.resetAt).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });

  return (
    <div role="status" aria-live="polite" className={`mb-2 flex items-center gap-2 rounded-xl border px-3 py-2 text-[11px] shadow-lg backdrop-blur-xl ${exhausted ? "border-rose-400/30 bg-rose-500/10 text-rose-100" : "border-amber-400/25 bg-amber-400/10 text-amber-100"}`}>
      <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
      <span className="min-w-0 flex-1">
        <strong className="font-bold tracking-wide">{exhausted ? "LIMIT REACHED" : "WARNING"} · {threshold}%</strong>
        <span className="ml-1.5 text-current/80">{exhausted ? `Your daily ${activeQuota.label} Credits allowance has been used.` : `You have used most of your daily ${activeQuota.label} Credits allowance.`}</span>
      </span>
      <span className="hidden flex-shrink-0 items-center gap-1 text-[10px] text-current/70 sm:flex"><Clock3 className="h-3 w-3" /> {reset}</span>
    </div>
  );
}
