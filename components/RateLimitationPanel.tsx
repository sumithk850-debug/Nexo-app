"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart3, Clock3, RefreshCw, TrendingUp, X, Mic, Code2, Zap } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

interface UnifiedUsage {
  low: number;
  medium: number;
  lowReserved?: number;
  mediumReserved?: number;
  max: number;
  maxReserved?: number;
  used: number;
  reserved: number;
  remaining: number;
  limit: number;
  requestCount: number;
  resetAt: string;
}
interface VoiceUsage {
  usedSeconds: number;
  remainingSeconds: number;
  limitSeconds: number;
  resetAt: string;
}
interface CraftV5Usage {
  remainingTokens: number;
  resetAt: string | null;
}
interface Props {
  sessionId: string;
  userId?: string;
  open: boolean;
  onClose: () => void;
}

const number = (value: number) => new Intl.NumberFormat("en-US").format(Math.max(0, value));
const percent = (used: number, limit: number) => limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
const duration = (seconds: number) => {
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
};

function Progress({ value, tone = "cyan" }: { value: number; tone?: "cyan" | "violet" | "blue" }) {
  const tones = { cyan: "from-cyan-400 to-sky-500", violet: "from-violet-400 to-indigo-500", blue: "from-blue-400 to-cyan-400" };
  return <div className="h-2 overflow-hidden rounded-full bg-white/10"><div className={`h-full rounded-full bg-gradient-to-r ${tones[tone]} transition-all duration-700`} style={{ width: `${value}%` }} /></div>;
}

export default function RateLimitationPanel({ sessionId, userId, open, onClose }: Props) {
  const [usage, setUsage] = useState<UnifiedUsage | null>(null);
  const [activity, setActivity] = useState<{ messageCount: number; coderCount: number; coderPausedUntil: string | null }>({ messageCount: 0, coderCount: 0, coderPausedUntil: null });
  const [voice, setVoice] = useState<VoiceUsage | null>(null);
  const [craftV5, setCraftV5] = useState<CraftV5Usage | null>(null);
  const [loading, setLoading] = useState(false);
  const [plan, setPlan] = useState("free");
  const [maxDailyLimit, setMaxDailyLimit] = useState(0);
  const [now, setNow] = useState(Date.now());

  const fetchUsage = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    try {
      const headers = new Headers({ "x-session-id": sessionId });
      if (userId) headers.set("x-user-id", userId);
      const [usageRes, voiceRes, craftRes] = await Promise.all([
        authenticatedFetch("/api/usage", { headers, cache: "no-store" }),
        authenticatedFetch("/api/nexo/voice/usage", { cache: "no-store" }),
        authenticatedFetch("/api/craft-v5/trial", { cache: "no-store" }),
      ]);
      if (usageRes.ok) {
        const data = await usageRes.json();
        setUsage(data.usage ?? null);
        setPlan(typeof data.plan === "string" && data.plan ? data.plan.toLowerCase() : "free");
        setMaxDailyLimit(Number(data.limits?.maxDailyTokens ?? 0));
        setActivity(data.legacyActivity ?? { messageCount: 0, coderCount: 0, coderPausedUntil: null });
      }
      if (voiceRes.ok) {
        const data = await voiceRes.json();
        setVoice(data.usage ?? null);
      } else setVoice(null);
      if (craftRes.ok) {
        const data = await craftRes.json();
        setCraftV5(data.tokenWindow ?? null);
      } else setCraftV5(null);
    } finally {
      setLoading(false);
    }
  }, [sessionId, userId]);

  useEffect(() => {
    if (!open) return;
    void fetchUsage();
    const refresh = window.setInterval(() => void fetchUsage(), 15_000);
    return () => window.clearInterval(refresh);
  }, [open, fetchUsage]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);

  if (!open) return null;

  const used = usage?.used ?? 0;
  const reserved = usage?.reserved ?? 0;
  const limit = usage?.limit ?? 18_000;
  const pct = percent(used + reserved, limit);
  const resetAt = usage?.resetAt ? new Date(usage.resetAt) : null;
  const resetSeconds = resetAt ? Math.max(0, Math.floor((resetAt.getTime() - now) / 1000)) : 0;
  const coderPaused = activity.coderPausedUntil && new Date(activity.coderPausedUntil).getTime() > now;
  const maxUsed = usage?.max ?? 0;
  const maxReserved = usage?.maxReserved ?? 0;
  const maxRemaining = Math.max(0, maxDailyLimit - maxUsed - maxReserved);

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center md:items-center" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="absolute inset-0 bg-black/65 backdrop-blur-sm" />
      <section role="dialog" aria-modal="true" aria-labelledby="intelligence-usage-title" className="relative flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-[#0b1018] shadow-2xl md:max-h-[82vh] md:rounded-2xl">
        <header className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-400/10 text-cyan-300"><TrendingUp className="h-4 w-4" /></div>
            <div>
              <h2 id="intelligence-usage-title" className="text-sm font-bold text-white">Intelligence Hub</h2>
              <p className="text-[11px] text-slate-400">Usage & Limitations</p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => void fetchUsage()} aria-label="Refresh usage" className="rounded-lg p-2 text-slate-400 transition hover:bg-white/10 hover:text-cyan-300"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></button>
            <button type="button" onClick={onClose} aria-label="Close usage dashboard" className="rounded-lg p-2 text-slate-400 transition hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
          </div>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5">
          <section className="rounded-2xl border border-cyan-400/15 bg-gradient-to-br from-cyan-400/10 via-slate-900 to-indigo-500/10 p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-slate-300">AI Daily Usage</p>
                <p className="mt-1 text-2xl font-bold tracking-tight text-white">{number(used)} <span className="text-xs font-medium text-slate-400">/ {number(limit)} tokens</span></p>
                <p className="mt-1 text-[11px] text-slate-400">{number(usage?.remaining ?? limit)} tokens remaining</p>
              </div>
              <div className="rounded-xl border border-cyan-300/15 bg-cyan-300/10 px-3 py-2 text-right">
                <p className="text-lg font-bold text-cyan-200">{pct}%</p>
                <p className="text-[9px] uppercase tracking-wider text-cyan-100/60">Used</p>
              </div>
            </div>
            <div className="mt-4"><Progress value={pct} /></div>
            {reserved > 0 && <p className="mt-2 text-[10px] text-slate-400">{number(reserved)} tokens currently reserved for active requests.</p>}
            <div className="mt-3 flex items-center justify-between text-[10px] text-slate-400">
              <span className="flex items-center gap-1"><Clock3 className="h-3 w-3" /> Resets in {String(Math.floor(resetSeconds / 3600)).padStart(2, "0")}:{String(Math.floor((resetSeconds % 3600) / 60)).padStart(2, "0")}:{String(resetSeconds % 60).padStart(2, "0")} UTC</span>
              <span>Shared Free allowance</span>
            </div>
          </section>

          <section className="flex items-center justify-between gap-3 rounded-2xl border border-amber-300/15 bg-amber-300/[0.05] p-4">
            <div>
              <h3 className="text-xs font-semibold text-white">Plan & Feature Access</h3>
              <p className="mt-1 text-[11px] text-slate-400">Current plan: <span className="font-semibold uppercase text-amber-200">{plan}</span></p>
              <p className="mt-1 text-[10px] text-slate-500">{["pro", "ultra"].includes(plan) ? "Low, Medium and Max modes are enabled." : "Low and Medium are available. Max requires Pro or Ultra."}</p>
            </div>
            <span className={`rounded-full border px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider ${["pro", "ultra"].includes(plan) ? "border-amber-300/30 bg-amber-300/10 text-amber-200" : "border-white/10 bg-white/5 text-slate-300"}`}>{["pro", "ultra"].includes(plan) ? "MAX UNLOCKED" : "FREE ACCESS"}</span>
          </section>

          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="mb-3 flex items-center justify-between"><h3 className="text-xs font-semibold text-white">Mode Breakdown</h3><span className="text-[10px] text-slate-500">18,000 shared tokens</span></div>
            {[{ name: "Low", value: (usage?.low ?? 0) + (usage?.lowReserved ?? 0), color: "cyan" as const }, { name: "Medium", value: (usage?.medium ?? 0) + (usage?.mediumReserved ?? 0), color: "violet" as const }].map((mode) => (
              <div key={mode.name} className="mb-3 last:mb-0">
                <div className="mb-1.5 flex items-center justify-between text-[11px]"><span className="font-medium text-slate-200">{mode.name}</span><span className="tabular-nums text-slate-400">{number(mode.value)}{(mode.name === "Low" ? usage?.lowReserved : usage?.mediumReserved) ? ` (${number(mode.name === "Low" ? usage?.lowReserved ?? 0 : usage?.mediumReserved ?? 0)} reserved)` : ""}</span></div>
                <Progress value={percent(mode.value, limit)} tone={mode.color} />
              </div>
            ))}
            <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-3 text-[11px]">
              <span className="font-medium text-slate-200">Max <span className="text-[9px] text-slate-500">(Pro / Ultra)</span></span>
              <span className="tabular-nums text-slate-400">{maxDailyLimit > 0 ? `${number(maxUsed)} / ${number(maxDailyLimit)} tokens${maxReserved > 0 ? ` · ${number(maxReserved)} reserved` : ""}` : "Upgrade required"}</span>
            </div>
            {maxDailyLimit > 0 && <>
              <div className="mt-2"><Progress value={percent(maxUsed + maxReserved, maxDailyLimit)} tone="blue" /></div>
              <p className="mt-1 text-[10px] text-slate-500">{number(maxRemaining)} Max tokens remaining today.</p>
            </>}
          </section>

          <div className="grid grid-cols-2 gap-3">
            <section className="rounded-2xl border border-violet-400/15 bg-violet-400/[0.06] p-3.5">
              <div className="flex items-center gap-2 text-violet-200"><Mic className="h-4 w-4" /><span className="text-xs font-semibold">Voice Usage</span></div>
              <p className="mt-2 text-lg font-bold text-white">{voice ? duration(voice.usedSeconds) : "—"}</p>
              <p className="text-[10px] text-slate-400">{voice ? `${duration(voice.remainingSeconds)} remaining` : "Sign in to view usage"}</p>
              <div className="mt-3"><Progress value={voice ? percent(voice.usedSeconds, voice.limitSeconds) : 0} tone="violet" /></div>
            </section>
            <section className="rounded-2xl border border-blue-400/15 bg-blue-400/[0.06] p-3.5">
              <div className="flex items-center gap-2 text-blue-200"><Code2 className="h-4 w-4" /><span className="text-xs font-semibold">Craft V5</span></div>
              <p className="mt-2 text-lg font-bold text-white">{craftV5 ? number(1000 - craftV5.remainingTokens) : "—"}</p>
              <p className="text-[10px] text-slate-400">{craftV5 ? `${number(craftV5.remainingTokens)} remaining` : "Sign in to view usage"}</p>
              <div className="mt-3"><Progress value={craftV5 ? percent(1000 - craftV5.remainingTokens, 1000) : 0} tone="blue" /></div>
            </section>
          </div>

          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <h3 className="mb-3 text-xs font-semibold text-white">Activity Statistics</h3>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex items-center gap-2"><Zap className="h-4 w-4 text-amber-300" /><div><p className="text-lg font-bold text-white">{number(activity.messageCount)}</p><p className="text-[10px] text-slate-400">Messages today</p></div></div>
              <div className="flex items-center gap-2"><BarChart3 className="h-4 w-4 text-rose-300" /><div><p className="text-lg font-bold text-white">{number(activity.coderCount)}</p><p className="text-[10px] text-slate-400">Coder actions</p></div></div>
            </div>
            {coderPaused && <p className="mt-3 rounded-lg border border-amber-400/20 bg-amber-400/10 p-2 text-[10px] text-amber-200">Coder allowance paused until {new Date(activity.coderPausedUntil!).toLocaleString()}.</p>}
          </section>
          <p className="text-center text-[10px] text-slate-500">Intelligence usage is recorded from provider-reported token totals. Active reservations are shown separately. Voice and Coder allowances remain separate.</p>
        </div>
      </section>
    </div>
  );
}
