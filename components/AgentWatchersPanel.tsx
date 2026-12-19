"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, Check, Copy, Loader2, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

type WatcherItem = {
  id: string;
  repo_full_name: string;
  watcher_type: "ci_failure_autofix" | "pr_auto_review" | "vercel_deploy_watch" | "scheduled_repo_audit";
  branch_filter: string;
  enabled: boolean;
  last_triggered_at: string | null;
  last_status: string | null;
  last_summary: string | null;
  last_mission_id: string | null;
};

type WatcherEventItem = {
  id: number;
  repo_full_name: string;
  event_type: string;
  ref_name: string | null;
  status: string;
  summary: string;
  mission_id: string | null;
  created_at: string;
};

const TYPE_LABELS: Record<WatcherItem["watcher_type"], string> = {
  ci_failure_autofix: "CI Failure Auto-Diagnose",
  pr_auto_review: "Pull Request Auto-Review",
  vercel_deploy_watch: "Vercel Deployment Watch",
  scheduled_repo_audit: "Daily Repo Health Audit",
};

export function AgentWatchersPanel({
  defaultRepo,
  onAuthRequired,
}: {
  defaultRepo?: string | null;
  onAuthRequired?: () => void;
}) {
  const [watchers, setWatchers] = useState<WatcherItem[]>([]);
  const [events, setEvents] = useState<WatcherEventItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [repoFullName, setRepoFullName] = useState(defaultRepo ?? "");
  const [watcherType, setWatcherType] = useState<WatcherItem["watcher_type"]>("ci_failure_autofix");
  const [branchFilter, setBranchFilter] = useState("main");
  const [saving, setSaving] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [githubAppInstalled, setGithubAppInstalled] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const webhookUrl = typeof window !== "undefined" ? `${window.location.origin}/api/webhooks/github` : "/api/webhooks/github";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authenticatedFetch("/api/watchers", { cache: "no-store" });
      if (res.status === 401) {
        onAuthRequired?.();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setWatchers(Array.isArray(data.watchers) ? data.watchers : []);
        setEvents(Array.isArray(data.events) ? data.events : []);
        setGithubAppInstalled(typeof data.githubAppInstalled === "boolean" ? data.githubAppInstalled : null);
        if (typeof data.selectedRepo === "string" && data.selectedRepo) {
          const sel = data.selectedRepo;
          setRepoFullName((prev) => prev || sel);
        }
        setError("");
      } else {
        setError(data.error || "Could not load watchers.");
      }
    } finally {
      setLoading(false);
    }
  }, [onAuthRequired]);

  useEffect(() => {
    void load();
  }, [load]);

  async function addWatcher(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const res = await authenticatedFetch("/api/watchers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "upsert",
          repoFullName: repoFullName.trim() || undefined,
          watcherType,
          branchFilter: branchFilter.trim() || "main",
          enabled: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not save watcher.");
        return;
      }
      if (data.watcher) {
        setWatchers((prev) => [data.watcher, ...prev.filter((w) => w.id !== data.watcher.id)]);
        setNotice("Proactive watcher activated.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function toggleWatcher(item: WatcherItem) {
    setBusyId(item.id);
    try {
      const res = await authenticatedFetch("/api/watchers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle", id: item.id, enabled: !item.enabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.watcher) {
        setWatchers((prev) => prev.map((w) => (w.id === item.id ? data.watcher : w)));
      }
    } finally {
      setBusyId(null);
    }
  }

  async function triggerNow(item: WatcherItem) {
    setBusyId(item.id);
    setError("");
    try {
      const res = await authenticatedFetch("/api/watchers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "trigger", id: item.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not trigger watcher.");
        return;
      }
      setNotice("Autonomous mission queued from watcher.");
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function deleteWatcher(id: string) {
    setBusyId(id);
    try {
      await authenticatedFetch(`/api/watchers?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      setWatchers((prev) => prev.filter((w) => w.id !== id));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="rounded-3xl border border-edge bg-panel shadow-[0_18px_60px_rgba(0,0,0,0.12)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-edge bg-gradient-to-r from-cyan/10 via-panel to-panel px-5 py-4">
        <div className="flex items-start gap-2.5">
          <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-cyan" />
          <div>
            <h2 className="text-base font-semibold text-ink">Event-Driven Autonomous Watchers</h2>
            <p className="text-xs leading-5 text-ink-muted">
              Automatically investigate failing CI workflows, review opened PRs, monitor Vercel deploys, and run daily health audits in the durable queue.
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
        <div className={`rounded-2xl border px-4 py-3 text-xs ${
          githubAppInstalled
            ? "border-emerald-500/25 bg-emerald-500/5 text-emerald-200"
            : "border-cyan/20 bg-cyan/5 text-ink-muted"
        }`}>
          <p className="font-semibold text-ink">
            {githubAppInstalled
              ? "GitHub App connected — events arrive automatically"
              : "Automatic GitHub App delivery"}
          </p>
          <p className="mt-0.5 leading-5">
            {githubAppInstalled
              ? "No webhook setup is needed on your repositories. Toggle watchers below for any repo where the KYVORIX GitHub App is installed."
              : "Install the KYVORIX GitHub App on your repositories to receive automatic CI failure and PR events — no manual webhook secret or URL required."}
          </p>
          <details className="mt-2">
            <summary className="cursor-pointer text-[11px] font-medium text-cyan">Platform owner webhook setup (optional)</summary>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-edge bg-panel px-3 py-2">
              <span className="min-w-0 truncate font-mono text-[11px] text-ink-muted">{webhookUrl}</span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(webhookUrl);
                    setCopiedWebhook(true);
                    setTimeout(() => setCopiedWebhook(false), 1500);
                  } catch {}
                }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-cyan/30 bg-cyan/10 px-2.5 py-1 text-[11px] font-medium text-cyan"
              >
                {copiedWebhook ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedWebhook ? "Copied" : "Copy URL"}
              </button>
            </div>
          </details>
        </div>

        <form onSubmit={addWatcher} className="grid gap-3 rounded-2xl border border-edge bg-canvas/60 p-4 sm:grid-cols-4">
          <input
            value={repoFullName}
            onChange={(e) => setRepoFullName(e.target.value)}
            placeholder="owner/repo (optional if connected)"
            className="rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
          />
          <select
            value={watcherType}
            onChange={(e) => setWatcherType(e.target.value as WatcherItem["watcher_type"])}
            className="rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
          >
            <option value="ci_failure_autofix">CI Failure Auto-Diagnose</option>
            <option value="pr_auto_review">PR Auto-Review</option>
            <option value="vercel_deploy_watch">Vercel Deploy Watch</option>
            <option value="scheduled_repo_audit">Daily Repo Health Audit</option>
          </select>
          <input
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            placeholder="Branch (e.g. main)"
            className="rounded-xl border border-edge bg-panel px-3 py-2 text-xs text-ink outline-none focus:border-cyan"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan px-4 py-2 text-xs font-semibold text-void transition hover:brightness-110 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Enable Watcher
          </button>
        </form>

        {error && <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</p>}
        {notice && <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">{notice}</p>}

        {watchers.length > 0 && (
          <div className="space-y-2">
            {watchers.map((w) => (
              <div key={w.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-edge bg-canvas/60 px-4 py-3 text-xs">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-ink">{TYPE_LABELS[w.watcher_type]}</span>
                    <span className="rounded-full border border-edge px-2 py-0.5 text-[10px] text-ink-muted">{w.repo_full_name} · {w.branch_filter}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${w.enabled ? "bg-emerald-500/15 text-emerald-300" : "bg-edge text-ink-muted"}`}>
                      {w.enabled ? "Active" : "Paused"}
                    </span>
                  </div>
                  {w.last_summary && <p className="mt-1 text-[11px] text-ink-faint">Last: {w.last_summary}</p>}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyId === w.id}
                    onClick={() => void triggerNow(w)}
                    className="inline-flex items-center gap-1 rounded-lg border border-cyan/30 bg-cyan/10 px-2.5 py-1 text-[11px] font-semibold text-cyan hover:bg-cyan/20"
                  >
                    <Play className="h-3 w-3" /> Run now
                  </button>
                  <button
                    type="button"
                    disabled={busyId === w.id}
                    onClick={() => void toggleWatcher(w)}
                    className="rounded-lg border border-edge px-2.5 py-1 text-[11px] text-ink-muted hover:text-ink"
                  >
                    {w.enabled ? "Pause" : "Resume"}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === w.id}
                    onClick={() => void deleteWatcher(w.id)}
                    className="rounded-lg border border-edge p-1 text-ink-muted hover:border-rose-400/40 hover:text-rose-300"
                    title="Delete watcher"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {events.length > 0 && (
          <details className="rounded-2xl border border-edge bg-canvas/50">
            <summary className="cursor-pointer px-4 py-2.5 text-xs font-semibold text-ink-muted">
              Recent Proactive Events ({events.length})
            </summary>
            <ul className="space-y-1.5 border-t border-edge p-4 text-xs text-ink-muted">
              {events.map((ev) => (
                <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate">
                    [{ev.event_type}] {ev.repo_full_name} — {ev.summary}
                  </span>
                  <span className="shrink-0 rounded-full border border-edge px-2 py-0.5 text-[10px]">{ev.status}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}
