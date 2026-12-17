"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle, Ban, Check, ChevronDown, Clock3, Database, ExternalLink, FileSearch, Globe2, Loader2, Rocket,
  MessageCircle, Search, ShieldCheck, Sparkles, Terminal, Circle, Users,
} from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";
import {
  sanitizeCommandOutput, type ActivityKind, type ActivityRow, type ActivityStatus,
} from "@/lib/activityTimeline";
import { PROGRESS_UI_TEXT, formatElapsedDuration, type ProgressLanguage } from "@/lib/progressSteps";
import type { JobImageInfo } from "@/lib/commandImages";
import { ScreenshotGallery } from "./ScreenshotGallery";
import { ACTIVE, LiveOutput, TASK_LABELS, statusText, stepIcon, type CommandJob } from "./CommandExecutionPanel";

export const KIND_ICON: Record<ActivityKind, typeof Circle> = {
  thinking: Sparkles, step: Circle, subagent: Users, read: FileSearch, search: Search, database: Database, deploy: Rocket,
  web: Globe2, command: Terminal, answer: Check, note: MessageCircle,
};

export const KIND_TONE: Record<ActivityKind, string> = {
  thinking: "border-cyan/30 bg-cyan/10 text-cyan",
  step: "border-edge bg-void/40 text-ink-muted",
  subagent: "border-cyan/30 bg-cyan/10 text-cyan",
  read: "border-slate-300/20 bg-slate-300/10 text-slate-200",
  search: "border-amber-400/25 bg-amber-400/10 text-amber-300",
  database: "border-emerald-400/25 bg-emerald-400/10 text-emerald-300",
  deploy: "border-zinc-200/20 bg-zinc-200/10 text-zinc-100",
  web: "border-sky-400/25 bg-sky-400/10 text-sky-300",
  command: "border-violet-400/30 bg-violet-400/10 text-violet-200",
  answer: "border-emerald-400/25 bg-emerald-400/10 text-emerald-300",
  note: "border-sky-400/30 bg-sky-400/10 text-sky-300",
};

export function StatusMark({ status, streaming }: { status: ActivityStatus; streaming: boolean }) {
  // A step still "running" after the reply stopped streaming was cut short: show it as stopped, not as spinning.
  if (status === "running" && streaming) return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-cyan motion-reduce:animate-none" aria-label="running" />;
  if (status === "running") return <Clock3 className="h-4 w-4 shrink-0 text-ink-faint" aria-label="stopped" />;
  if (status === "failed") return <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" aria-label="failed" />;
  if (status === "waiting") return <ShieldCheck className="h-4 w-4 shrink-0 text-amber-300" aria-label="waiting" />;
  return <Check className="h-4 w-4 shrink-0 text-emerald-300" aria-label="done" />;
}

/** A command job's live steps and output, polled only while the row is open and the job is still running. */
function CommandRunDetail({ jobId, lang, streaming }: { jobId: string; lang: ProgressLanguage; streaming: boolean }) {
  const ui = PROGRESS_UI_TEXT[lang];
  const [job, setJob] = useState<CommandJob | null>(null);
  const [images, setImages] = useState<JobImageInfo[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await authenticatedFetch(`/api/command-execution?id=${jobId}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (response.ok && payload?.job) {
        const next = payload.job as CommandJob;
        setJob({ ...next, log_tail: typeof next.log_tail === "string" ? sanitizeCommandOutput(next.log_tail) : next.log_tail });
        if (Array.isArray(payload.images)) setImages(payload.images as JobImageInfo[]);
        setFailed(false);
      } else setFailed(true);
    } catch { setFailed(true); }
  }, [jobId]);

  useEffect(() => { void load(); }, [load]);
  const active = job ? ACTIVE.has(job.status) : streaming;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 3000);
    return () => window.clearInterval(timer);
  }, [active, load]);

  async function cancel() {
    if (!job || busy) return;
    setBusy(true);
    try {
      await authenticatedFetch("/api/command-execution", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel", id: job.id }) });
      await load();
    } finally { setBusy(false); }
  }

  if (!job) return <p className="mt-2 text-xs text-ink-faint">{failed ? "…" : "Loading…"}</p>;
  return (
    <div className="mt-3 min-w-0">
      <p className="break-words text-xs text-ink-muted">{job.repo_full_name} · {statusText(job.status)}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {job.tasks.map((task) => <span key={task} className="rounded-full border border-edge px-2 py-0.5 text-[11px] text-ink-muted">{TASK_LABELS[task] ?? task}</span>)}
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
            </li>
          ))}
        </ol>
      )}
      {images.length > 0 && <ScreenshotGallery jobId={job.id} images={images} lang={lang} />}
      <LiveOutput job={job} defaultOpen={ACTIVE.has(job.status)} />
      {job.last_error && <p className="mt-2 break-words text-xs leading-5 text-rose-300">{job.last_error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {ACTIVE.has(job.status) && job.workflow_run_id && (
          <button type="button" onClick={() => void cancel()} disabled={busy} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/30 px-3 text-xs text-rose-300 transition hover:bg-rose-500/10 disabled:opacity-50">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}{ui.cancelRun}
          </button>
        )}
        {job.workflow_url && (
          <a href={job.workflow_url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-edge px-3 text-xs text-cyan transition hover:border-cyan/40">
            {ui.runnerLogs} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
    </div>
  );
}

export function ActivityRowView({ row, lang, streaming, clock, defaultOpen = false }: { row: ActivityRow; lang: ProgressLanguage; streaming: boolean; clock: number; defaultOpen?: boolean }) {
  const ui = PROGRESS_UI_TEXT[lang];
  const [open, setOpen] = useState(defaultOpen);
  const Icon = KIND_ICON[row.kind];
  const live = row.status === "running" && streaming;
  const duration = row.id === "thinking" ? null : row.endedAt !== undefined
    ? formatElapsedDuration(row.startedAt, row.endedAt)
    : live ? formatElapsedDuration(row.startedAt, clock) : null;
  const hasDetails = Boolean(row.target || row.result || row.jobId || row.url || row.repository);
  const failed = row.status === "failed";
  const bodyId = `activity-${row.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  if (row.kind === "thinking") {
    return (
      <section aria-label={ui.thought} className="rounded-2xl border border-cyan/20 bg-cyan/[0.05] p-3.5">
        <div className="mb-1.5 flex items-center gap-2 text-cyan"><Sparkles className="h-4 w-4" aria-hidden="true" /><h3 className="text-xs font-bold">{ui.thought}</h3></div>
        <p className="whitespace-pre-line break-words text-sm leading-6 text-ink-muted">{row.result}</p>
      </section>
    );
  }

  return (
    <div className={`min-w-0 rounded-2xl border ${failed ? "border-rose-400/30 bg-rose-400/[0.04]" : live ? "border-cyan/30 bg-cyan/[0.04]" : "border-edge/80 bg-panel/40"}`} data-kind={row.kind} data-status={row.status}>
      <button
        type="button"
        onClick={() => hasDetails && setOpen((value) => !value)}
        aria-expanded={hasDetails ? open : undefined}
        aria-controls={hasDetails ? bodyId : undefined}
        disabled={!hasDetails}
        className="flex min-h-[48px] w-full min-w-0 items-center gap-3 rounded-2xl px-3 py-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan disabled:cursor-default"
      >
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${KIND_TONE[row.kind]}`}><Icon className="h-4 w-4" aria-hidden="true" /></span>
        <span className="min-w-0 flex-1">
          <span className={`block break-words text-sm font-medium leading-5 ${failed ? "text-rose-200" : "text-ink"}`}>{row.title}</span>
          {row.target && !open && <span className="mt-0.5 block truncate font-mono text-[11px] text-ink-faint">{row.target}</span>}
        </span>
        {duration && <span className="shrink-0 text-[11px] tabular-nums text-ink-faint">{duration}</span>}
        <StatusMark status={row.status} streaming={streaming} />
        {hasDetails && <ChevronDown className={`h-4 w-4 shrink-0 text-ink-faint transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden="true" />}
      </button>
      {open && hasDetails && (
        <div id={bodyId} className="border-t border-edge/60 px-3 pb-3 pt-2.5 text-xs">
          {row.target && (
            <div className="mb-2"><p className="text-[11px] font-semibold text-ink-faint">{ui.target}</p><p className="mt-0.5 break-words font-mono text-[11px] leading-4 text-ink-muted">{row.target}</p></div>
          )}
          {row.result && (
            <div className="mb-2"><p className="text-[11px] font-semibold text-ink-faint">{ui.result}</p><p className={`mt-0.5 break-words leading-5 ${failed ? "text-rose-200" : "text-ink-muted"}`}>{row.result}</p></div>
          )}
          {row.verification && row.verification !== "none" && row.status === "done" && (
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/25 px-2 py-1 text-[10px] text-emerald-300"><ShieldCheck className="h-3 w-3" aria-hidden="true" />{ui.verified}</span>
          )}
          {row.verification === "none" && row.status === "done" && <span className="inline-flex rounded-md border border-edge px-2 py-1 text-[10px] text-ink-faint">{ui.unverified}</span>}
          {row.url && (
            <a href={row.url} target="_blank" rel="noopener noreferrer" className="ml-2 inline-flex min-h-[32px] items-center gap-1 text-[11px] font-semibold text-cyan underline-offset-4 hover:underline">{row.repository ?? "Source"} <ExternalLink className="h-3 w-3" aria-hidden="true" /></a>
          )}
          {row.kind === "command" && row.jobId && <CommandRunDetail jobId={row.jobId} lang={lang} streaming={live} />}
        </div>
      )}
    </div>
  );
}
