"use client";

import { useCallback, useEffect, useState } from "react";
import { BookMarked, CheckCircle2, Eye, Loader2, Play, RefreshCw, Sparkles, Wrench, XCircle } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";
import type { SelfHealLoopRecord } from "@/lib/selfHealLoop";

export function SelfHealPanel({
  defaultRepo,
  onAuthRequired,
}: {
  defaultRepo?: string | null;
  onAuthRequired?: () => void;
}) {
  const [loops, setLoops] = useState<SelfHealLoopRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [advancingId, setAdvancingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [repoFullName, setRepoFullName] = useState(defaultRepo ?? "");
  const [branchName, setBranchName] = useState("main");
  const [goal, setGoal] = useState("");
  const [commandJobId, setCommandJobId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authenticatedFetch("/api/self-heal", { cache: "no-store" });
      if (res.status === 401) {
        onAuthRequired?.();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setLoops(Array.isArray(data.loops) ? data.loops : []);
        setError("");
      } else {
        setError(data.error || "Could not load self-heal loops.");
      }
    } finally {
      setLoading(false);
    }
  }, [onAuthRequired]);

  useEffect(() => {
    void load();
  }, [load]);

  async function startLoop(e: React.FormEvent) {
    e.preventDefault();
    if (!goal.trim() || starting) return;
    setStarting(true);
    setError("");
    try {
      const res = await authenticatedFetch("/api/self-heal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          repoFullName: repoFullName.trim() || undefined,
          branchName: branchName.trim() || "main",
          goal: goal.trim(),
          commandJobId: commandJobId.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not start self-heal loop.");
        return;
      }
      if (data.loop) setLoops((prev) => [data.loop, ...prev]);
      setGoal("");
      setCommandJobId("");
    } finally {
      setStarting(false);
    }
  }

  async function advanceLoop(loopId: string) {
    setAdvancingId(loopId);
    try {
      const res = await authenticatedFetch("/api/self-heal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "advance", loopId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.loop) {
        setLoops((prev) => prev.map((item) => (item.id === loopId ? data.loop : item)));
      }
    } finally {
      setAdvancingId(null);
    }
  }

  return (
    <section className="rounded-3xl border border-edge bg-panel shadow-[0_18px_60px_rgba(0,0,0,0.12)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-edge bg-gradient-to-r from-cyan/10 via-panel to-panel px-5 py-4">
        <div className="flex items-start gap-2.5">
          <Wrench className="mt-0.5 h-5 w-5 shrink-0 text-cyan" />
          <div>
            <h2 className="text-base font-semibold text-ink">Closed-Loop Self-Heal (Build → Test → Visual Verify)</h2>
            <p className="text-xs leading-5 text-ink-muted">
              Tracks runner build/test failures, synthesizes fixes using learned Playbooks, verifies layout screenshots, and distills new Playbooks on recovery.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-edge px-3 py-1.5 text-xs text-ink-muted transition hover:border-cyan/40 hover:text-ink"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      <div className="space-y-4 p-5">
        <form onSubmit={startLoop} className="space-y-3 rounded-2xl border border-edge bg-canvas/60 p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              value={repoFullName}
              onChange={(e) => setRepoFullName(e.target.value)}
              placeholder="owner/repo (optional if GitHub connected)"
              className="rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
            />
            <input
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              placeholder="Branch (default: main)"
              className="rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
            />
            <input
              value={commandJobId}
              onChange={(e) => setCommandJobId(e.target.value)}
              placeholder="Optional Runner Job UUID"
              className="rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
            />
          </div>
          <textarea
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            required
            rows={2}
            placeholder="Describe the build/test/UI fix goal (e.g. Fix failing TypeScript check & verify mobile header layout)"
            className="w-full rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={starting || !goal.trim()}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan px-4 py-2 text-xs font-semibold text-void transition hover:brightness-110 disabled:opacity-50"
            >
              {starting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              Start Closed-Loop Repair
            </button>
          </div>
        </form>

        {error && <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</p>}

        {loading ? (
          <div className="flex items-center gap-2 py-4 text-xs text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin text-cyan" /> Loading verification loops…
          </div>
        ) : loops.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-edge p-6 text-center text-xs text-ink-muted">
            No self-heal loops started yet.
          </p>
        ) : (
          <div className="space-y-3">
            {loops.map((loop) => (
              <article key={loop.id} className="rounded-2xl border border-edge bg-canvas/60 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-ink">{loop.repoFullName} ({loop.branchName})</h3>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                          loop.status === "verified_ready"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                            : loop.status === "needs_attention"
                              ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                              : "border-cyan/30 bg-cyan/10 text-cyan"
                        }`}
                      >
                        {loop.status.replace("_", " ")} · attempt {loop.iteration}/{loop.maxIterations}
                      </span>
                      {loop.learnedPlaybookId && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                          <BookMarked className="h-3 w-3" /> Playbook learned
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-ink-muted">{loop.goal}</p>
                  </div>
                  {loop.status !== "verified_ready" && (
                    <button
                      type="button"
                      disabled={advancingId === loop.id}
                      onClick={() => void advanceLoop(loop.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan/35 bg-cyan/10 px-3 py-1.5 text-xs font-semibold text-cyan hover:bg-cyan/20 disabled:opacity-50"
                    >
                      {advancingId === loop.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                      Check & Advance
                    </button>
                  )}
                </div>

                {loop.visualVerdict && (
                  <div className="mt-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3 text-xs text-emerald-200">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <Eye className="h-3.5 w-3.5" /> Visual Screenshot Verdict
                    </span>
                    <p className="mt-1 text-ink-muted">{loop.visualVerdict}</p>
                  </div>
                )}

                {loop.preparedDiffSummary && (
                  <details className="mt-3 rounded-xl border border-edge bg-panel/60">
                    <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-ink-muted">
                      Diagnosis & Repair Plan
                    </summary>
                    <pre className="whitespace-pre-wrap break-words border-t border-edge p-3 font-sans text-xs leading-5 text-ink">
                      {loop.preparedDiffSummary}
                    </pre>
                  </details>
                )}

                {loop.iterations.length > 0 && (
                  <ol className="mt-3 space-y-1.5 text-xs text-ink-muted">
                    {loop.iterations.map((it, idx) => (
                      <li key={`${loop.id}-${idx}`} className="flex items-start gap-2">
                        {it.phase === "verified_ready" ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        ) : it.failureSignature ? (
                          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                        ) : (
                          <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan" />
                        )}
                        <span className="min-w-0 flex-1 break-words">
                          #{it.attempt} · {it.summary}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
