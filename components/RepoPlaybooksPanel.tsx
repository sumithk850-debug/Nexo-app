"use client";

import { useCallback, useEffect, useState } from "react";
import { BookMarked, CheckCircle2, Loader2, Plus, RefreshCw, ShieldAlert, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";
import type { RepoPlaybookRecord } from "@/lib/repoPlaybooks";

export function RepoPlaybooksPanel({
  defaultRepo,
  onAuthRequired,
}: {
  defaultRepo?: string | null;
  onAuthRequired?: () => void;
}) {
  const [playbooks, setPlaybooks] = useState<RepoPlaybookRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [repoFilter, setRepoFilter] = useState(defaultRepo ?? "");
  const [showAdd, setShowAdd] = useState(false);

  const [title, setTitle] = useState("");
  const [repoFullName, setRepoFullName] = useState(defaultRepo ?? "global");
  const [symptom, setSymptom] = useState("");
  const [rootCause, setRootCause] = useState("");
  const [verifiedFix, setVerifiedFix] = useState("");
  const [preventionRule, setPreventionRule] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = repoFilter.trim() ? `?repo=${encodeURIComponent(repoFilter.trim())}` : "";
      const res = await authenticatedFetch(`/api/playbooks${qs}`, { cache: "no-store" });
      if (res.status === 401) {
        onAuthRequired?.();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not load Repo Playbooks.");
        return;
      }
      setPlaybooks(Array.isArray(data.playbooks) ? data.playbooks : []);
      setError("");
    } catch {
      setError("Could not reach Playbooks service.");
    } finally {
      setLoading(false);
    }
  }, [repoFilter, onAuthRequired]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitFeedback(id: string, helped: boolean) {
    setBusyId(id);
    try {
      const res = await authenticatedFetch("/api/playbooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "feedback", id, helped }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.playbook) {
        setPlaybooks((prev) => prev.map((item) => (item.id === id ? data.playbook : item)));
        setNotice(helped ? "Playbook confidence boosted." : "Playbook confidence lowered.");
      }
    } finally {
      setBusyId(null);
    }
  }

  async function removePlaybook(id: string) {
    setBusyId(id);
    try {
      const res = await authenticatedFetch(`/api/playbooks?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (res.ok) {
        setPlaybooks((prev) => prev.filter((item) => item.id !== id));
      }
    } finally {
      setBusyId(null);
    }
  }

  async function createPlaybook(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !symptom.trim() || !verifiedFix.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const res = await authenticatedFetch("/api/playbooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          title: title.trim(),
          repoFullName: repoFullName.trim() || "global",
          symptom: symptom.trim(),
          rootCause: rootCause.trim() || symptom.trim(),
          verifiedFix: verifiedFix.trim(),
          preventionRule: preventionRule.trim() || verifiedFix.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not save playbook.");
        return;
      }
      if (data.playbook) {
        setPlaybooks((prev) => [data.playbook, ...prev.filter((p) => p.id !== data.playbook.id)]);
      }
      setTitle("");
      setSymptom("");
      setRootCause("");
      setVerifiedFix("");
      setPreventionRule("");
      setShowAdd(false);
      setNotice("Repo Playbook saved. KYVORIX applies it automatically on future matching tasks.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-3xl border border-edge bg-panel shadow-[0_18px_60px_rgba(0,0,0,0.12)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-edge bg-gradient-to-r from-cyan/10 via-panel to-panel px-5 py-4">
        <div className="flex items-start gap-2.5">
          <BookMarked className="mt-0.5 h-5 w-5 shrink-0 text-cyan" />
          <div>
            <h2 className="text-base font-semibold text-ink">Self-Learning Repo Playbooks</h2>
            <p className="text-xs leading-5 text-ink-muted">
              Procedural lessons distilled automatically from fixed errors and verified builds so KYVORIX learns over time and stops repeating mistakes.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan/30 bg-cyan/10 px-3 py-1.5 text-xs font-semibold text-cyan transition hover:bg-cyan/20"
          >
            <Plus className="h-3.5 w-3.5" /> Add Lesson
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-edge px-3 py-1.5 text-xs text-ink-muted transition hover:border-cyan/40 hover:text-ink"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={repoFilter}
            onChange={(e) => setRepoFilter(e.target.value)}
            placeholder="Filter by owner/repo (leave empty for all)"
            className="min-w-[220px] flex-1 rounded-xl border border-edge bg-canvas px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
          />
        </div>

        {showAdd && (
          <form onSubmit={createPlaybook} className="space-y-3 rounded-2xl border border-cyan/25 bg-canvas/70 p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="Rule title (e.g. Never skip lease_token check on mission cancel)"
                className="rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
              />
              <input
                value={repoFullName}
                onChange={(e) => setRepoFullName(e.target.value)}
                placeholder="owner/repo or global"
                className="rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
              />
            </div>
            <textarea
              value={symptom}
              onChange={(e) => setSymptom(e.target.value)}
              required
              rows={2}
              placeholder="Failure symptom / error signature"
              className="w-full rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
            />
            <textarea
              value={rootCause}
              onChange={(e) => setRootCause(e.target.value)}
              rows={2}
              placeholder="Root cause (optional)"
              className="w-full rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
            />
            <textarea
              value={verifiedFix}
              onChange={(e) => setVerifiedFix(e.target.value)}
              required
              rows={2}
              placeholder="Verified fix pattern"
              className="w-full rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
            />
            <input
              value={preventionRule}
              onChange={(e) => setPreventionRule(e.target.value)}
              placeholder="Prevention rule for future agent runs"
              className="w-full rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAdd(false)} className="rounded-lg border border-edge px-3 py-1.5 text-xs text-ink-muted">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan px-4 py-1.5 text-xs font-semibold text-void disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save Playbook
              </button>
            </div>
          </form>
        )}

        {error && <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</p>}
        {notice && <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">{notice}</p>}

        {loading ? (
          <div className="flex items-center gap-2 py-4 text-xs text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin text-cyan" /> Loading learned playbooks…
          </div>
        ) : playbooks.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-edge p-6 text-center text-xs leading-5 text-ink-muted">
            No Repo Playbooks stored yet. When self-healing loops or missions recover from errors, verified lessons are automatically distilled here.
          </div>
        ) : (
          <div className="space-y-3">
            {playbooks.map((pb) => {
              const pct = Math.round(pb.confidence * 100);
              return (
                <article key={pb.id} className="rounded-2xl border border-edge bg-canvas/60 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-ink">{pb.title}</h3>
                        <span className="rounded-full border border-cyan/30 bg-cyan/10 px-2 py-0.5 text-[10px] font-semibold text-cyan">
                          {pct}% confidence
                        </span>
                        <span className="rounded-full border border-edge px-2 py-0.5 text-[10px] text-ink-muted">
                          {pb.repoFullName}
                        </span>
                        <span className="rounded-full border border-edge px-2 py-0.5 text-[10px] text-ink-faint">
                          {pb.sourceKind}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-ink-faint">
                        Verified {pb.successCount}× · Failed {pb.failureCount}×
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyId === pb.id}
                        onClick={() => void submitFeedback(pb.id, true)}
                        title="Rule helped — boost confidence"
                        className="rounded-lg border border-edge p-1.5 text-ink-muted transition hover:border-emerald-400/40 hover:text-emerald-300"
                      >
                        <ThumbsUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === pb.id}
                        onClick={() => void submitFeedback(pb.id, false)}
                        title="Rule outdated — lower confidence"
                        className="rounded-lg border border-edge p-1.5 text-ink-muted transition hover:border-amber-400/40 hover:text-amber-300"
                      >
                        <ThumbsDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === pb.id}
                        onClick={() => void removePlaybook(pb.id)}
                        title="Delete playbook"
                        className="rounded-lg border border-edge p-1.5 text-ink-muted transition hover:border-rose-400/40 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                    <div className="rounded-xl border border-edge/70 bg-panel/60 p-2.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                        <ShieldAlert className="h-3 w-3" /> Symptom & Root Cause
                      </span>
                      <p className="mt-1 text-ink-muted">{pb.symptom}</p>
                      <p className="mt-1 text-ink-faint">{pb.rootCause}</p>
                    </div>
                    <div className="rounded-xl border border-edge/70 bg-panel/60 p-2.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" /> Rule & Verified Fix
                      </span>
                      <p className="mt-1 font-medium text-ink">{pb.preventionRule}</p>
                      <p className="mt-1 text-ink-muted">{pb.verifiedFix}</p>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
