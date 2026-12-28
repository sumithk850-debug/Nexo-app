"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

interface Session {
  status: "starting" | "running" | "waiting_approval" | "done" | "failed" | "cancelled";
  steps: Array<{ label: string; state: "running" | "done" | "failed" | "waiting" }>;
  url: string | null;
  frameSeq: number;
  pending: string | null;
  answer: string | null;
}

const POLL_MS = 2000;
const FINISHED = ["done", "failed", "cancelled"];
const TEXT = {
  en: { view: "Live browser", last: "Last picture", waiting: "Waiting for the first picture…", ask: "Allow this step?", approve: "Approve", deny: "Cancel", close: "Close", failed: "Could not send your reply. Try again." },
  si: { view: "Browser එක සජීවීව", last: "අන්තිම පින්තූරය", waiting: "පළමු පින්තූරය එනතුරු…", ask: "මේ පියවරට ඉඩ දෙනවද?", approve: "ඉඩ දෙනවා", deny: "එපා", close: "වසන්න", failed: "පිළිතුර යැවුණේ නැහැ. නැවත උත්සාහ කරන්න." },
};

function host(url: string | null): string {
  try { return url ? new URL(url).hostname : ""; } catch { return ""; }
}

/** The browser run inside the reply's timeline: its steps, then one box whose picture keeps changing. */
export function BrowserLiveView({ jobId, lang, answered, onStatusChange }: { jobId: string; lang: "en" | "si"; answered: boolean; onStatusChange?: (jobId: string, status: string) => void }) {
  const ui = TEXT[lang];
  const [session, setSession] = useState<Session | null>(null);
  const [picture, setPicture] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const shown = useRef(0);
  const url = useRef<string | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let misses = 0;
    shown.current = 0;
    async function poll() {
      let finished = false;
      try {
        const response = await authenticatedFetch(`/api/browser-agent?id=${jobId}`, { cache: "no-store" });
        if (response.ok) {
          const { session: next } = await response.json() as { session: Session };
          if (stopped) return;
          misses = 0;
          setSession(next);
          onStatusChangeRef.current?.(jobId, next.status);
          if (next.frameSeq > shown.current) {
            const image = await authenticatedFetch(`/api/browser-agent?id=${jobId}&frame=1`, { cache: "no-store" });
            if (image.ok) {
              const blob = await image.blob();
              if (stopped) return;
              // The old address is released only after the new picture has replaced it.
              const previous = url.current;
              url.current = URL.createObjectURL(blob);
              setPicture(url.current);
              if (previous) window.setTimeout(() => URL.revokeObjectURL(previous), 1000);
              shown.current = next.frameSeq;
            }
          }
          finished = FINISHED.includes(next.status);
        } else if (response.status === 404) misses += 1;
      } catch { /* try again */ }
      if (!stopped && !finished && misses < 5) timer = window.setTimeout(poll, document.hidden ? POLL_MS * 4 : POLL_MS);
    }
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = null;
    };
  }, [jobId]);

  async function decide(decision: "approve" | "deny") {
    setSending(true);
    setError("");
    try {
      const response = await authenticatedFetch("/api/browser-agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: jobId, decision }) });
      if (!response.ok) setError(ui.failed);
    } catch { setError(ui.failed); }
    setSending(false);
  }

  if (!session) {
    return (
      <div className="mt-2 min-w-0 rounded-2xl border border-edge/80 bg-panel/50 px-3 py-2.5 text-xs text-ink-muted" data-browser-run="loading">
        <span className="inline-flex items-center gap-2">
          <Loader2 className="h-3.5 w-3.5 shrink-0 text-cyan motion-safe:animate-spin motion-reduce:animate-none" aria-hidden="true" />
          <span>{ui.waiting}</span>
        </span>
      </div>
    );
  }
  const live = !FINISHED.includes(session.status);

  return (
    <div className="mt-2 min-w-0" data-browser-run={session.status}>
      <ul className="space-y-1.5">
        {session.steps.map((step, index) => (
          <li key={`${index}-${step.label}`} className="flex min-w-0 items-start gap-2 text-sm leading-5" data-step-state={step.state}>
            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
              {step.state === "done" ? <Check className="h-4 w-4 text-emerald-400" aria-label="done" />
                : step.state === "failed" ? <X className="h-4 w-4 text-rose-400" aria-label="failed" />
                  : step.state === "running" && live ? <Loader2 className="h-3.5 w-3.5 text-cyan motion-safe:animate-spin" aria-label="running" />
                    : <span className="h-3 w-3 rounded-full border border-amber-300" aria-label="waiting" />}
            </span>
            <span className="min-w-0 flex-1 break-words text-ink">{step.label}</span>
          </li>
        ))}
      </ul>

      <figure className="mt-3 overflow-hidden rounded-2xl border border-edge bg-panel/60">
        <figcaption className="flex items-center justify-between gap-2 border-b border-edge/70 px-3 py-2 text-[11px] text-ink-muted">
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            {live && <span className="h-2 w-2 rounded-full bg-emerald-400 motion-safe:animate-pulse" aria-hidden="true" />}
            {live ? ui.view : ui.last}
          </span>
          <span className="min-w-0 truncate">{host(session.url)}</span>
        </figcaption>
        {picture ? (
          <button type="button" onClick={() => setOpen(true)} className="block max-h-96 w-full overflow-hidden" aria-label={ui.view}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={picture} alt={host(session.url)} className="h-auto w-full" />
          </button>
        ) : (
          <div className="flex h-40 items-center justify-center gap-2 text-xs text-ink-faint">
            {live && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}{ui.waiting}
          </div>
        )}
      </figure>

      {session.pending && (
        <div className="mt-2 rounded-xl border border-amber-300/40 bg-amber-300/10 p-3 text-sm text-ink">
          <p className="font-semibold">{ui.ask}</p>
          <p className="mt-1 break-words text-xs text-ink-muted">{session.pending}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={sending} onClick={() => void decide("approve")} className="min-h-10 flex-1 rounded-lg bg-emerald-500 px-3 text-sm font-semibold text-black disabled:opacity-50">{ui.approve}</button>
            <button type="button" disabled={sending} onClick={() => void decide("deny")} className="min-h-10 flex-1 rounded-lg border border-edge px-3 text-sm disabled:opacity-50">{ui.deny}</button>
          </div>
          {error && <p className="mt-1 text-xs text-rose-300">{error}</p>}
        </div>
      )}

      {/* When the reply itself already gave the result, it is not repeated here. */}
      {!answered && session.answer && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-ink" data-browser-answer="true">{session.answer}</p>}

      {open && picture && (
        <div className="fixed inset-0 z-[80] flex flex-col bg-black/90" role="dialog" aria-modal="true" onClick={() => setOpen(false)}>
          <button type="button" className="m-3 inline-flex h-10 w-10 items-center justify-center self-end rounded-full bg-white/10 text-white" aria-label={ui.close}><X className="h-5 w-5" /></button>
          <div className="min-h-0 flex-1 overflow-auto px-3 pb-6">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={picture} alt={host(session.url)} className="mx-auto h-auto max-w-full rounded-lg" />
          </div>
        </div>
      )}
    </div>
  );
}
