"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight, Clock3, Loader2, X, XCircle } from "lucide-react";

import type { ActionEvent } from "@/lib/actionEngine";
import { buildActivityRows, countRows, filterRows, type ActivityFilter } from "@/lib/activityTimeline";
import { ActivityRowView } from "@/components/ActivityRows";

import {
  PROGRESS_UI_TEXT,
  summarizeProgress,
  type MessageProgress,
  type ProgressStep,
} from "@/lib/progressSteps";

const SHEET_EXIT_MS = 180;
const NO_EVENTS: readonly ActionEvent[] = [];

function StateIcon({ state }: { state: "running" | "done" | "failed" | "stopped" | "waiting" }) {
  if (state === "running") return <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none text-cyan" aria-hidden="true" />;
  if (state === "failed") return <XCircle className="h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />;
  if (state === "stopped") return <Clock3 className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />;
  if (state === "waiting") return <Clock3 className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />;
  return <Check className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />;
}

export function ProgressSummary({ progress, streaming, actionEvents = NO_EVENTS }: { progress: MessageProgress; streaming: boolean; actionEvents?: readonly ActionEvent[] }) {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [entered, setEntered] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const ui = PROGRESS_UI_TEXT[progress.lang];
  const summary = summarizeProgress(progress, streaming, progress.lang, clock);
  const stepCount = progress.steps.length;
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const allRows = useMemo(() => buildActivityRows(progress, actionEvents, { thinking: ui.thought }), [progress, actionEvents, ui.thought]);
  const counts = useMemo(() => countRows(allRows), [allRows]);
  const rows = useMemo(() => {
    const filtered = filterRows(allRows, filter);
    return filter === "all" ? filtered : filtered.filter((row) => row.kind !== "thinking");
  }, [allRows, filter]);
  const firstCommandId = useMemo(() => allRows.find((row) => row.kind === "command" && row.status === "running")?.id, [allRows]);

  const openSheet = useCallback(() => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setOpen(true);
    setEntered(false);
  }, []);

  const close = useCallback(() => {
    setEntered(false);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      setOpen(false);
      triggerRef.current?.focus();
    }, SHEET_EXIT_MS);
  }, []);

  // Slide the sheet in after it mounts, and lock page scrolling while it is open.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      setEntered(true);
      closeRef.current?.focus();
    });
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key === "Tab") {
        const dialog = closeRef.current?.closest<HTMLElement>('[role="dialog"]');
        const focusable = dialog?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
        if (!focusable?.length) return;
        const first = focusable[0];
        if (dialog && !dialog.contains(document.activeElement)) { event.preventDefault(); first.focus(); return; }
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, close]);

  useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
  }, []);

  useEffect(() => {
    if (!streaming) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [streaming]);

  // Keep the newest step in view while work is still happening.
  useEffect(() => {
    if (!open || !streaming) return;
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [open, streaming, stepCount, progress.steps]);

  const meaningfulStepCount = progress.steps.filter((step) =>
    !["send", "plan", "read", "context", "connect", "answer"].includes(step.key)
  ).length;
  // Do not surface a status chip for routine chat setup or model-generated filler.
  if (meaningfulStepCount === 0 && actionEvents.length === 0) return null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={openSheet}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${ui.open}: ${summary.label}`}
        className="group/progress mb-2 flex w-full max-w-full items-center gap-2.5 rounded-xl border border-edge/80 bg-panel/60 px-3 py-2.5 text-left text-xs text-ink-muted shadow-sm transition-colors hover:border-cyan/30 hover:bg-panel hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan"
      >
        <StateIcon state={summary.state} />
        <span className="min-w-0 flex-1 truncate" aria-live="polite">{summary.label}</span>
        {summary.meta && <span className="shrink-0 max-w-[42%] truncate text-[11px] tabular-nums text-ink-faint">{summary.meta}</span>}
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-faint transition-transform group-hover/progress:translate-x-0.5" aria-hidden="true" />
      </button>

      {open && typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[80] flex items-end justify-center md:items-stretch md:justify-end">
            <div
              className={`absolute inset-0 bg-black/60 transition-opacity duration-200 motion-reduce:transition-none ${entered ? "opacity-100" : "opacity-0"}`}
              onClick={close}
              aria-hidden="true"
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              className={`relative flex max-h-[85vh] w-full max-w-lg flex-col rounded-t-2xl border border-b-0 border-edge bg-panel shadow-[0_-18px_60px_rgba(0,0,0,0.45)] transition-transform duration-200 ease-out motion-reduce:transition-none md:max-h-none md:h-full md:max-w-[28rem] md:rounded-none md:rounded-l-2xl md:border-b md:border-r-0 md:shadow-[-18px_0_60px_rgba(0,0,0,0.45)] ${entered ? "translate-y-0 md:translate-x-0" : "translate-y-full md:translate-y-0 md:translate-x-full"}`}
            >
              <div className="mx-auto mt-2.5 h-1 w-11 shrink-0 rounded-full bg-edge md:hidden" aria-hidden="true" />
              <div className="relative flex shrink-0 items-center justify-center px-5 pb-3 pt-3">
                <button
                  ref={closeRef}
                  type="button"
                  onClick={close}
                  aria-label={ui.close}
                  className="absolute left-4 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-void/60 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
                <h2 id={titleId} className="text-base font-semibold text-ink">{ui.title}</h2>
              </div>

              <div className="flex shrink-0 items-center gap-2 overflow-x-auto px-5 pb-3" role="tablist" aria-label={ui.title}>
                {([
                  ["all", ui.filterAll, counts.total],
                  ["commands", ui.filterCommands, counts.commands],
                  ["issues", ui.filterIssues, counts.failed + counts.waiting],
                ] as const).map(([id, label, count]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={filter === id}
                    onClick={() => setFilter(id)}
                    className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan ${filter === id ? "border-cyan/50 bg-cyan/10 text-cyan" : "border-edge text-ink-muted hover:text-ink"}`}
                  >
                    {label}<span className="tabular-nums text-ink-faint">{count}</span>
                  </button>
                ))}
              </div>

              <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-1 sm:px-5">
                {rows.length === 0 ? (
                  <p className="py-8 text-center text-sm text-ink-faint">{ui.emptyFilter}</p>
                ) : (
                  <ol className="m-0 list-none space-y-2.5 p-0">
                    {rows.map((row) => (
                      <li key={row.id}>
                        <ActivityRowView row={row} lang={progress.lang} streaming={streaming} clock={clock} defaultOpen={row.id === firstCommandId} />
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
