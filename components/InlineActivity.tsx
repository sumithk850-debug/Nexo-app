"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, ChevronDown, Clock3, Loader2 } from "lucide-react";
import type { ActionEvent } from "@/lib/actionEngine";
import {
  buildActivityRows, formatTimelineDuration, groupActivityRows, groupSubtitle, groupTitle, timelineElapsedMs, timelineOutcome,
  type ActivityKind, type ActivityRow,
} from "@/lib/activityTimeline";
import { PROGRESS_UI_TEXT, type MessageProgress } from "@/lib/progressSteps";
import { ActivityRowView, KIND_ICON, KIND_TONE, StatusMark } from "./ActivityRows";

const NO_EVENTS: readonly ActionEvent[] = [];
const FADE_IN = "motion-safe:animate-[kvx-activity-in_0.28s_ease-out]";

/** One card for a run of same-kind work: icon, "Ran 2 commands", what ran and how each ended; expands to full detail. */
function TimelineGroup({ kind, rows, lang, streaming, clock }: { kind: ActivityKind; rows: ActivityRow[]; lang: "en" | "si"; streaming: boolean; clock: number }) {
  const ui = PROGRESS_UI_TEXT[lang];
  const liveCommand = rows.some((row) => row.kind === "command" && row.status === "running" && row.jobId);
  const [override, setOverride] = useState<boolean | null>(null);
  const expanded = override ?? liveCommand;
  const Icon = KIND_ICON[kind];
  const failed = rows.some((row) => row.status === "failed");
  return (
    <div className={`min-w-0 rounded-2xl border ${failed ? "border-rose-400/30 bg-rose-400/[0.04]" : "border-edge/80 bg-panel/50"} ${FADE_IN}`} data-kind={kind} data-group="true">
      <button
        type="button"
        onClick={() => setOverride(!expanded)}
        aria-expanded={expanded}
        aria-label={`${groupTitle(kind, rows.length, lang)} — ${expanded ? ui.hideDetails : ui.openDetails}`}
        className="flex min-h-[52px] w-full min-w-0 items-center gap-3 rounded-2xl px-3 py-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan"
      >
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${KIND_TONE[kind]}`}><Icon className="h-4 w-4" aria-hidden="true" /></span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-semibold leading-5 text-ink">{groupTitle(kind, rows.length, lang)}</span>
          <span className="block text-xs leading-4 text-cyan/80">{groupSubtitle(kind, lang)}</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-ink-faint transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {expanded ? (
        <div className="space-y-2 border-t border-edge/60 p-2.5">
          {rows.map((row) => <ActivityRowView key={row.id} row={row} lang={lang} streaming={streaming} clock={clock} defaultOpen={row.status === "running" || row.status === "failed"} />)}
        </div>
      ) : (
        <ul className="space-y-1.5 px-2.5 pb-2.5">
          {rows.map((row) => (
            <li key={row.id} className="flex min-w-0 items-start gap-2 rounded-xl border border-edge/70 bg-void/50 px-3 py-2" data-status={row.status}>
              <span className="min-w-0 flex-1">
                {row.target && <code className="block break-words font-mono text-[12px] leading-4 text-ink">{row.target}</code>}
                {(row.result || !row.target) && <span className={`mt-0.5 block break-words text-xs leading-5 ${row.status === "failed" ? "text-rose-200" : "text-ink-muted"}`}>{row.result ?? row.title}</span>}
              </span>
              <span className="mt-0.5"><StatusMark status={row.status} streaming={streaming} /></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The chat's live activity block: "Worked for 4m 12s", a vertical timeline of narration lines, grouped command / read /
 * search cards, and an honest outcome. It fills in while the answer is still being worked on and stays with the message.
 */
export function InlineActivity({ progress, actionEvents = NO_EVENTS, streaming }: { progress?: MessageProgress; actionEvents?: readonly ActionEvent[]; streaming: boolean }) {
  const lang = progress?.lang ?? "en";
  const ui = PROGRESS_UI_TEXT[lang];
  const [clock, setClock] = useState(() => Date.now());
  const [override, setOverride] = useState<boolean | null>(null);

  useEffect(() => {
    if (!streaming) return;
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [streaming]);

  const rows = useMemo(() => buildActivityRows(progress, actionEvents, { thinking: ui.thought }), [progress, actionEvents, ui.thought]);
  const items = useMemo(() => groupActivityRows(rows), [rows]);
  if (rows.length === 0) return null;

  const outcome = timelineOutcome(rows, streaming);
  const current = streaming ? [...rows].reverse().find((row) => row.status === "running" && row.kind !== "thinking" && row.kind !== "note") : undefined;
  const open = override ?? (streaming || items.length <= 8 || outcome === "issues");
  const elapsed = formatTimelineDuration(timelineElapsedMs(rows, streaming, clock));
  const outcomeTone = outcome === "completed" ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-200" : outcome === "issues" ? "border-rose-400/40 bg-rose-400/10 text-rose-200" : "border-amber-400/40 bg-amber-400/10 text-amber-200";

  return (
    <section
      aria-label={ui.title}
      aria-live="polite"
      data-outcome={outcome}
      className="mb-3 min-w-0 overflow-hidden rounded-[20px] border border-cyan/25 bg-gradient-to-b from-cyan/[0.05] to-void/60 p-2.5 shadow-[0_0_24px_rgba(34,211,238,0.08)] sm:p-3"
    >
      <button
        type="button"
        onClick={() => setOverride(!open)}
        aria-expanded={open}
        className="flex min-h-[44px] w-full items-center gap-3 rounded-2xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-violet-400/50 bg-violet-500/10 text-violet-200">
          {streaming ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Clock3 className="h-4 w-4" aria-hidden="true" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold leading-5 text-ink">{streaming ? ui.workingFor : ui.workedFor} {elapsed}</span>
          {current && <span className="block truncate text-xs leading-4 text-ink-faint">{current.title}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-cyan">{open ? ui.hideActivity : ui.showActivity}<ChevronDown className={`h-4 w-4 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden="true" /></span>
      </button>

      {open && (
        <ol className="relative mt-3 space-y-3 pl-8">
          <span aria-hidden="true" className="absolute bottom-4 left-[15px] top-3 w-px bg-gradient-to-b from-cyan/70 via-violet-500/60 to-emerald-400/60" />
          {items.map((item, index) => {
            const key = item.type === "group" ? `g-${item.rows[0].id}` : item.row.id;
            const running = item.type === "group" ? item.rows.some((row) => row.status === "running") : item.row.status === "running";
            return (
              <li key={`${key}-${index}`} className="relative min-w-0">
                <span aria-hidden="true" className={`absolute -left-[22px] top-5 h-3 w-3 rounded-full border-2 border-void ${running && streaming ? "bg-cyan shadow-[0_0_10px_rgba(34,211,238,0.9)] motion-safe:animate-pulse" : item.type === "note" ? "bg-sky-400" : "bg-violet-400"}`} />
                {item.type === "note" ? (
                  <div className={`flex min-w-0 items-start gap-3 rounded-2xl border border-sky-400/25 bg-sky-400/[0.07] px-3 py-2.5 ${FADE_IN}`} data-kind={item.row.kind}>
                    <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${KIND_TONE.note}`}>{(() => { const Icon = KIND_ICON[item.row.kind === "thinking" ? "thinking" : "note"]; return <Icon className="h-4 w-4" aria-hidden="true" />; })()}</span>
                    <p className="min-w-0 flex-1 whitespace-pre-line break-words text-sm leading-6 text-ink">{item.row.kind === "thinking" ? item.row.result : item.row.title}</p>
                  </div>
                ) : item.type === "step" ? (
                  <div className={`flex min-w-0 items-center gap-2 px-1 py-1.5 text-xs text-ink-muted ${FADE_IN}`} data-kind={item.row.kind} data-status={item.row.status}>
                    <StatusMark status={item.row.status} streaming={streaming} />
                    <span className="min-w-0 flex-1 break-words">{item.row.title}{item.row.target ? ` · ${item.row.target}` : ""}</span>
                  </div>
                ) : (
                  <TimelineGroup kind={item.kind} rows={item.rows} lang={lang} streaming={streaming} clock={clock} />
                )}
              </li>
            );
          })}
          {outcome !== "working" && (
            <li className="relative min-w-0" data-outcome-row={outcome}>
              <span aria-hidden="true" className={`absolute -left-[24px] top-3 flex h-4 w-4 items-center justify-center rounded-full border-2 border-void ${outcome === "completed" ? "bg-emerald-400" : outcome === "issues" ? "bg-rose-400" : "bg-amber-400"}`} />
              <div className={`flex min-h-[48px] min-w-0 items-center gap-3 rounded-2xl border px-3 py-2 ${outcomeTone} ${FADE_IN}`}>
                {outcome === "completed" ? <Check className="h-5 w-5 shrink-0" aria-hidden="true" /> : <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />}
                <span className="min-w-0 flex-1 text-sm font-semibold">{outcome === "completed" ? ui.taskCompleted : outcome === "issues" ? ui.taskIssues : ui.taskStopped}</span>
                <span className="shrink-0 rounded-full bg-black/25 px-2.5 py-0.5 text-[11px] font-semibold">{outcome === "completed" ? ui.success : outcome === "issues" ? ui.needsAttention : ui.stoppedBadge}</span>
              </div>
            </li>
          )}
        </ol>
      )}
    </section>
  );
}
