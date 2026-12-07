"use client";

import { AlertTriangle, CheckCircle2, Globe2, Loader2 } from "lucide-react";

import type { ProgressLanguage } from "@/lib/progressSteps";
import type { WebResearchCardState } from "@/lib/types";

const TEXT: Record<ProgressLanguage, { running: string; done: string; failed: string; pages: (done: number, total: number) => string }> = {
  en: {
    running: "Searching the web",
    done: "Web search complete",
    failed: "Web search could not finish",
    pages: (done, total) => `${done} of ${total} pages read`,
  },
  si: {
    running: "Searching the web",
    done: "Web search complete",
    failed: "Web search could not finish",
    pages: (done, total) => `පිටු ${total}න් ${done}ක් කියවා ඇත`,
  },
};

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * Card shown inside the assistant reply while web research runs. All text is
 * rendered as plain text with normal letter spacing so Sinhala and Latin script
 * stay intact.
 */
export function WebSearchCard({ research }: { research: WebResearchCardState }) {
  const text = TEXT[research.lang];
  const host = hostOf(research.url);
  const total = research.totalPages ?? 0;
  const done = research.completedPages ?? 0;
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null;

  const tone =
    research.status === "failed"
      ? "border-rose-400/25 bg-rose-400/5 text-rose-200"
      : research.status === "done"
        ? "border-emerald-400/25 bg-emerald-400/5 text-emerald-200"
      : "border-sky-400/25 bg-sky-400/[0.055] text-sky-200";
  const title = research.status === "failed" ? text.failed : research.status === "done" ? text.done : text.running;

  return (
    <section role="status" aria-live="polite" aria-busy={research.status === "running"} data-phase={research.status} className={`relative mb-3 w-full min-w-0 overflow-hidden rounded-2xl border px-3.5 py-3 shadow-[0_10px_28px_rgba(0,0,0,0.12)] ${tone}`}>
      <span aria-hidden className={`absolute inset-y-0 left-0 w-[3px] opacity-90 ${research.status === "failed" ? "bg-rose-400" : research.status === "done" ? "bg-emerald-400" : "bg-sky-300"}`} />
      {research.status === "running" && (
        <span aria-hidden className="absolute inset-x-0 top-0 h-[2px] overflow-hidden">
          <span className="block h-full w-1/3 bg-sky-300 animate-[kyvorix-sweep_1.4s_ease-in-out_infinite] motion-reduce:animate-none motion-reduce:w-full motion-reduce:opacity-40" />
        </span>
      )}
      <div className="flex min-w-0 items-start gap-3 pl-1">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-current/20 bg-void/25">
          {research.status === "running" ? (
            <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          ) : research.status === "failed" ? (
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Globe2 className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
            <span className="min-w-0 break-words text-sm font-semibold leading-5">{title}</span>
          </div>
          <span className="mt-1 inline-flex rounded-full border border-current/25 bg-void/25 px-2 py-0.5 text-[10px] font-semibold">{research.status === "running" ? "Searching" : research.status === "failed" ? "Failed" : "Complete"}</span>
        </div>
      </div>
      {research.message && research.status !== "done" && (
        <p className="mt-2 break-words text-xs leading-5 text-ink">{research.message}</p>
      )}
      {(host || percent !== null) && (
        <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5 text-[10px] text-ink-faint">
          {host && <span className="max-w-full break-words rounded-md border border-edge/60 bg-void/20 px-2 py-1 font-mono">{host}</span>}
          {total > 0 && <span>{text.pages(done, total)}</span>}
        </div>
      )}
      {percent !== null && research.status === "running" && (
        <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-edge/70" aria-hidden="true">
          <div className="h-full rounded-full bg-sky-300 transition-all duration-300" style={{ width: `${Math.max(percent, 6)}%` }} />
        </div>
      )}
    </section>
  );
}
