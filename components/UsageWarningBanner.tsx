"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Clock3 } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

interface Props { sessionId: string; userId?: string; }

export function UsageWarningBanner({ sessionId, userId }: Props) {
  const [usage, setUsage] = useState<{ used: number; reserved: number; limit: number; resetAt: string } | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setInterval> | undefined;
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
      timer = setInterval(() => void refresh(), 20_000);
    }
    return () => { active = false; if (timer) clearInterval(timer); };
  }, [sessionId, userId]);

  if (!usage || usage.limit <= 0) return null;
  const pct = Math.min(100, Math.floor(((usage.used + usage.reserved) / usage.limit) * 100));
  if (pct < 90) return null;
  const threshold = pct >= 100 ? 100 : 90 + Math.floor((pct - 90) / 2) * 2;
  const exhausted = threshold === 100;
  const reset = new Date(usage.resetAt).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });

  return (
    <div role="status" aria-live="polite" className={`mb-2 flex items-center gap-2 rounded-xl border px-3 py-2 text-[11px] shadow-lg backdrop-blur-xl ${exhausted ? "border-rose-400/30 bg-rose-500/10 text-rose-100" : "border-amber-400/25 bg-amber-400/10 text-amber-100"}`}>
      <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
      <span className="min-w-0 flex-1">
        <strong className="font-bold tracking-wide">{exhausted ? "LIMIT REACHED" : "WARNING"} · {threshold}%</strong>
        <span className="ml-1.5 text-current/80">{exhausted ? "Your daily AI token allowance has been used." : "You have used most of your daily AI token allowance."}</span>
      </span>
      <span className="hidden flex-shrink-0 items-center gap-1 text-[10px] text-current/70 sm:flex"><Clock3 className="h-3 w-3" /> {reset}</span>
    </div>
  );
}
