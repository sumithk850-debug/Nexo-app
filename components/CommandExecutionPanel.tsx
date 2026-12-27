"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, Ban, CheckCircle2, ChevronDown, Clock3, Copy, ExternalLink, Loader2, MinusCircle, RefreshCw, Terminal, XCircle } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

export type JobStep = { name: string; status: string; conclusion: string | null; command?: string };
export type CommandJob = {
  id: string;
  title: string;
  repo_full_name: string;
  tasks: string[];
  status: "queued" | "running" | "completed" | "failed" | "cancelled" | "timed_out";
  workflow_url: string | null;
  workflow_run_id: number | null;
  progress: JobStep[];
  log_tail?: string | null;
  last_error: string | null;
  created_at: string;
  started_at: string | null;
  deadline_at: string | null;
  completed_at: string | null;
};

export const TASK_LABELS: Record<string, string> = {
  clone: "Clone repository",
  install: "Install dependencies",
  build: "Build project",
  test: "Run tests",
  inspect: "Inspect repository",
  lint: "Lint checks",
  "live-progress": "Live progress tests",
  "action-engine": "Action Engine tests",
  "durable-missions": "Durable mission tests",
  screenshot: "App screenshots",
  browse: "Live browser",
  "git-status": "Git status",
  "diff-check": "Patch whitespace check",
  command: "Custom command",
  push: "Push changes",
};
export const ACTIVE = new Set(["queued", "running"]);

export function statusText(status: CommandJob["status"]) {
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
  if (status === "completed") return <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />;
  if (status === "failed" || status === "timed_out") return <XCircle className="h-5 w-5 shrink-0 text-red-400" />;
  if (status === "running") return <Loader2 className="h-5 w-5 shrink-0 animate-spin text-cyan" />;
  return <Clock3 className="h-5 w-5 shrink-0 text-ink-faint" />;
}

export function stepIcon(step: JobStep) {
  if (step.conclusion === "success") return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />;
  if (step.conclusion === "failure") return <XCircle className="h-4 w-4 shrink-0 text-red-400" />;
  if (step.conclusion === "skipped" || step.conclusion === "cancelled") return <MinusCircle className="h-4 w-4 shrink-0 text-ink-faint" />;
  if (step.status === "in_progress") return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-cyan" />;
  return <Clock3 className="h-4 w-4 shrink-0 text-ink-faint" />;
}

function formatTime(value: string) {
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }
  catch { return value; }
}

/** Every command and its output, wrapped to the screen width so it never scrolls sideways on a phone. */
export function LiveOutput({ job, defaultOpen }: { job: CommandJob; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const [loadedText, setLoadedText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const preRef = useRef<HTMLPreElement>(null);
  const stickRef = useRef(true);
  const active = ACTIVE.has(job.status);
  const text = (typeof job.log_tail === "string" && job.log_tail ? job.log_tail : loadedText) ?? "";

  // Finished jobs are listed without their output; fetch it when the user opens it.
  useEffect(() => {
    if (!open || active || job.log_tail || loadedText !== null) return;
    let cancelled = false;
    void authenticatedFetch(`/api/command-execution?id=${job.id}`, { cache: "no-store" })
      .then((response) => response.json().catch(() => ({})))
      .then((payload) => { if (!cancelled) setLoadedText(typeof payload?.job?.log_tail === "string" ? payload.job.log_tail : ""); })
      .catch(() => { if (!cancelled) setLoadedText(""); });
    return () => { cancelled = true; };
  }, [open, active, job.id, job.log_tail, loadedText]);

  // Follow new output unless the user scrolled up to read.
  useEffect(() => {
    const node = preRef.current;
    if (open && node && stickRef.current) node.scrollTop = node.scrollHeight;
  }, [text, open]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard may be unavailable */ }
  }

  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-edge bg-panel px-3 text-left text-sm text-ink transition hover:border-cyan/40"
      >
        <span className="inline-flex items-center gap-2"><Terminal className="h-4 w-4 text-cyan" /> Live output{active && <span className="rounded-full bg-cyan/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-cyan">live</span>}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-ink-muted transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="mt-2">
          <pre
            ref={preRef}
            onScroll={(event) => {
              const node = event.currentTarget;
              stickRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
            }}
            className="max-h-[55vh] min-h-[6rem] overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words rounded-xl border border-edge bg-black/70 p-3 font-mono text-[11px] leading-5 text-emerald-200 sm:text-xs"
            aria-live={active ? "polite" : "off"}
          >
            {text || (active ? "Waiting for the runner to start…" : loadedText === null ? "Loading…" : "No output was recorded for this task.")}
          </pre>
          {text && (
            <button type="button" onClick={() => void copy()} className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-edge px-3 text-xs text-ink-muted transition hover:border-cyan/40 hover:text-ink">
              <Copy className="h-3.5 w-3.5" /> {copied ? "Copied" : "Copy output"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function CommandExecutionPanel({ onAuthRequired }: { onAuthRequired?: () => void } = {}) {
  const [jobs, setJobs] = useState<CommandJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [authRequired, setAuthRequired] = useState(false);

  const hasActive = useMemo(() => jobs.some((job) => ACTIVE.has(job.status)), [jobs]);

  const loadJobs = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    else setRefreshing(true);
    try {
      const response = await authenticatedFetch("/api/command-execution", { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) {
        setJobs([]);
        setError("");
        setAuthRequired(true);
        onAuthRequired?.();
        return;
      }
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
  }, [onAuthRequired]);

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
    // Live output: refresh quickly while something runs, and not at all while the tab is hidden.
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void loadJobs(true); }, 4000);
    return () => window.clearInterval(timer);
  }, [hasActive, loadJobs]);

  if (authRequired) return null;

  return (
    <section className="mb-6 overflow-hidden rounded-2xl border border-cyan/20 bg-panel shadow-[0_12px_50px_rgba(0,0,0,0.12)]">
      <div className="flex flex-col gap-3 border-b border-edge bg-gradient-to-r from-cyan/10 via-panel to-panel px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex min-w-0 items-start gap-2">
          <Activity className="mt-0.5 h-4 w-4 shrink-0 text-cyan" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink">Command Execution</h2>
            <p className="text-xs leading-5 text-ink-muted">Isolated GitHub Actions tasks · up to 3 at once · 4 hours each</p>
          </div>
        </div>
        <button onClick={() => void loadJobs(true)} disabled={refreshing} className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-edge px-4 text-xs text-ink-muted transition hover:border-cyan/40 hover:text-ink disabled:opacity-50 sm:min-h-0 sm:rounded-lg sm:px-3 sm:py-1.5">
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>
      <div className="space-y-3 p-3 sm:p-5">
        {loading ? (
          <p className="text-sm text-ink-muted">Loading command tasks…</p>
        ) : error ? (
          <p role="alert" className="break-words text-sm text-red-400">{error}</p>
        ) : jobs.length === 0 ? (
          <p className="text-sm leading-6 text-ink-muted">No command tasks yet. Ask the assistant to clone a repository and run its tests, or run any command; every step and its output will appear here live.</p>
        ) : jobs.map((job, jobIndex) => (
          <article key={job.id} className="min-w-0 rounded-xl border border-edge bg-void/60 p-3 sm:p-4">
            <div className="flex items-start gap-2.5">
              {statusIcon(job.status)}
              <div className="min-w-0 flex-1">
                <h3 className="break-words text-sm font-medium leading-5 text-ink">{job.title}</h3>
                <p className="mt-0.5 break-words text-xs leading-5 text-ink-muted">{job.repo_full_name} · {statusText(job.status)}</p>
                <p className="text-[11px] text-ink-faint">{formatTime(job.created_at)}</p>
              </div>
            </div>
            {((ACTIVE.has(job.status) && job.workflow_run_id) || job.workflow_url) && (
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                {ACTIVE.has(job.status) && job.workflow_run_id && (
                  <button onClick={() => void cancelJob(job)} disabled={busyId !== null} className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-red-500/30 px-4 text-sm text-red-400 transition hover:bg-red-500/10 disabled:opacity-50 sm:min-h-0 sm:py-1.5 sm:text-xs">
                    {busyId === job.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                    Cancel
                  </button>
                )}
                {job.workflow_url && (
                  <a href={job.workflow_url} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-edge px-4 text-sm text-cyan transition hover:border-cyan/40 sm:min-h-0 sm:py-1.5 sm:text-xs">
                    Runner logs on GitHub <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {job.tasks.map((task) => (
                <span key={task} className="rounded-full border border-edge px-2 py-1 text-[11px] text-ink-muted">{TASK_LABELS[task] ?? task}</span>
              ))}
            </div>
            {job.progress.length > 0 && (
              <ol className="mt-3 space-y-2">
                {job.progress.map((step, index) => (
                  <li key={`${job.id}-${index}`} className="flex items-start gap-2 text-xs">
                    <span className="mt-0.5">{stepIcon(step)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words leading-5 text-ink">{step.name}</span>
                      {step.command && <code className="block break-all font-mono text-[11px] leading-4 text-ink-faint">{step.command}</code>}
                    </span>
                    <span className={`shrink-0 text-[11px] ${step.conclusion === "success" ? "text-emerald-400" : step.status === "in_progress" ? "text-cyan" : step.conclusion === "failure" ? "text-red-400" : "text-ink-faint"}`}>
                      {step.conclusion ?? step.status.replace("_", " ")}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <LiveOutput job={job} defaultOpen={ACTIVE.has(job.status) && jobIndex === 0} />
            {job.last_error && <p className="mt-3 break-words text-xs leading-5 text-red-400">{job.last_error}</p>}
            {job.deadline_at && ACTIVE.has(job.status) && <p className="mt-2 text-[11px] text-ink-faint">Hard deadline: {formatTime(job.deadline_at)}</p>}
          </article>
        ))}
      </div>
    </section>
  );
}
