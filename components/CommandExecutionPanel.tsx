"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, Ban, CheckCircle2, Clock3, ExternalLink, Loader2, RefreshCw, XCircle } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

type CommandJob = {
  id: string;
  title: string;
  repo_full_name: string;
  tasks: string[];
  status: "queued" | "running" | "completed" | "failed" | "cancelled" | "timed_out";
  workflow_url: string | null;
  workflow_run_id: number | null;
  progress: Array<{ name: string; status: string; conclusion: string | null }>;
  last_error: string | null;
  created_at: string;
  started_at: string | null;
  deadline_at: string | null;
  completed_at: string | null;
};

const TASK_LABELS: Record<string, string> = {
  clone: "Clone repository",
  install: "Install dependencies",
  build: "Build project",
  test: "Run tests",
  inspect: "Inspect repository",
  lint: "Lint checks",
  "live-progress": "Live progress tests",
  "action-engine": "Action Engine tests",
  "durable-missions": "Durable mission tests",
  "git-status": "Git status",
  "diff-check": "Patch whitespace check",
};
const ACTIVE = new Set(["queued", "running"]);

function statusText(status: CommandJob["status"]) {
  switch (status) {
    case "queued": return "Queued";
    case "running": return "Running";
    case "completed": return "Completed";
    case "failed": return "Failed";
    case "cancelled": return "Cancelled";
    case "timed_out": return "Stopped at the 4-hour limit";
  }
}

function statusIcon(status: CommandJob["status"]) {
  if (status === "completed") return <CheckCircle2 className="h-4 w-4 text-emerald-400" />;
  if (status === "failed" || status === "timed_out") return <XCircle className="h-4 w-4 text-red-400" />;
  if (status === "running") return <Loader2 className="h-4 w-4 animate-spin text-cyan" />;
  return <Clock3 className="h-4 w-4 text-ink-faint" />;
}

function formatTime(value: string) {
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }
  catch { return value; }
}

export function CommandExecutionPanel() {
  const [jobs, setJobs] = useState<CommandJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const hasActive = useMemo(() => jobs.some((job) => ACTIVE.has(job.status)), [jobs]);

  const loadJobs = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    else setRefreshing(true);
    try {
      const response = await authenticatedFetch("/api/command-execution", { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not load command tasks.");
      const listed = Array.isArray(payload.jobs) ? payload.jobs as CommandJob[] : [];
      const active = listed.filter((job) => ACTIVE.has(job.status)).slice(0, 3);
      const refreshed = await Promise.all(active.map(async (job) => {
        try {
          const current = await authenticatedFetch(`/api/command-execution?id=${job.id}`, { cache: "no-store" });
          const detail = await current.json().catch(() => ({}));
          return current.ok && detail.job ? detail.job as CommandJob : job;
        } catch { return job; }
      }));
      const byId = new Map(refreshed.map((job) => [job.id, job]));
      setJobs(listed.map((job) => byId.get(job.id) ?? job));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load command tasks.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  async function cancelJob(job: CommandJob) {
    if (!job.workflow_run_id || busyId) return;
    setBusyId(job.id);
    setError("");
    try {
      const response = await authenticatedFetch("/api/command-execution", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel", id: job.id }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not cancel this command task.");
      await loadJobs(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not cancel this command task.");
    } finally {
      setBusyId(null);
    }
  }

  useEffect(() => { void loadJobs(); }, [loadJobs]);
  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => { void loadJobs(true); }, 10000);
    return () => window.clearInterval(timer);
  }, [hasActive, loadJobs]);

  return (
    <section className="mb-6 overflow-hidden rounded-2xl border border-cyan/20 bg-panel shadow-[0_12px_50px_rgba(0,0,0,0.12)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-edge bg-gradient-to-r from-cyan/10 via-panel to-panel px-4 py-4 sm:px-5">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-cyan" />
          <div>
            <h2 className="text-sm font-semibold text-ink">Command Execution</h2>
            <p className="text-xs text-ink-muted">Isolated GitHub Actions tasks · maximum 4 hours per task</p>
          </div>
        </div>
        <button onClick={() => void loadJobs(true)} disabled={refreshing} className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs text-ink-muted transition hover:border-cyan/40 hover:text-ink disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>
      <div className="space-y-3 p-4 sm:p-5">
        {loading ? (
          <p className="text-sm text-ink-muted">Loading command tasks…</p>
        ) : error ? (
          <p role="alert" className="text-sm text-red-400">{error}</p>
        ) : jobs.length === 0 ? (
          <p className="text-sm text-ink-muted">No command tasks yet. When a model runs an approved development task, its live status will appear here.</p>
        ) : jobs.map((job) => (
          <article key={job.id} className="rounded-xl border border-edge bg-void/60 p-3 sm:p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-2">
                {statusIcon(job.status)}
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-medium text-ink">{job.title}</h3>
                  <p className="mt-0.5 text-xs text-ink-muted">{job.repo_full_name} · {statusText(job.status)} · {formatTime(job.created_at)}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {ACTIVE.has(job.status) && job.workflow_run_id && (
                  <button onClick={() => void cancelJob(job)} disabled={busyId !== null} className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-2.5 py-1.5 text-xs text-red-400 transition hover:bg-red-500/10 disabled:opacity-50">
                    {busyId === job.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Ban className="h-3 w-3" />}
                    Cancel
                  </button>
                )}
                {job.workflow_url && (
                  <a href={job.workflow_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-cyan hover:underline">
                    Runner logs <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {job.tasks.map((task) => (
                <span key={task} className="rounded-full border border-edge px-2 py-1 text-[11px] text-ink-muted">{TASK_LABELS[task] ?? task}</span>
              ))}
            </div>
            {job.progress.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {job.progress.map((step, index) => (
                  <div key={`${job.id}-${index}`} className="flex items-center justify-between gap-3 text-xs">
                    <span className="truncate text-ink-muted">{step.name}</span>
                    <span className={step.conclusion === "success" ? "text-emerald-400" : step.status === "in_progress" ? "text-cyan" : step.conclusion === "failure" ? "text-red-400" : "text-ink-faint"}>
                      {step.conclusion ?? step.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {job.last_error && <p className="mt-3 text-xs text-red-400">{job.last_error}</p>}
            {job.deadline_at && ACTIVE.has(job.status) && <p className="mt-2 text-[11px] text-ink-faint">Hard deadline: {formatTime(job.deadline_at)}</p>}
          </article>
        ))}
      </div>
    </section>
  );
}
