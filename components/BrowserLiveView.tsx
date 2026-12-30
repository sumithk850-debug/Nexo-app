"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Check, CornerDownLeft, Delete, Globe, Hand, Loader2, Lock, Maximize2, MousePointerClick, Pause, Play, Send, Square, X } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";
import { BROWSER_PICK_EVENT, type UserInput } from "@/lib/browserActions";

interface Box { x: number; y: number; w: number; h: number }
interface Session {
  status: "starting" | "running" | "waiting_approval" | "done" | "failed" | "cancelled";
  steps: Array<{ label: string; state: "running" | "done" | "failed" | "waiting"; shot?: number }>;
  url: string | null;
  frameSeq: number;
  pending: string | null;
  pendingKind: "plan" | "handoff" | "action" | null;
  answer: string | null;
  control: "agent" | "user";
  paused: boolean;
  plan: string[];
  cursor: { x: number; y: number; at: number } | null;
  elements: Array<{ tag: string; type: string; label: string; box: Box }>;
}
type Control = "approve" | "deny" | "pause" | "resume" | "stop" | "takeover" | "giveback" | "input";

const POLL_MS = 900;
const FINISHED = ["done", "failed", "cancelled"];
/** The runner's screen; the picture always has this shape, so taps and boxes line up with it. */
const SCREEN = { w: 412, h: 800 };
const TEXT = {
  en: {
    view: "Live browser", live: "LIVE", last: "Last picture", starting: "Starting a private browser…", opening: "Opening the website…", first: "Capturing the first picture…",
    plan: "Here is my plan", start: "Start", cancel: "Cancel", ask: "Allow this step?", approve: "Approve", deny: "Don't allow",
    handoff: "This step needs you", handoffNote: "Take over, do it yourself on the picture, then give control back. Nothing you type is put in the chat or shown to the AI as text.",
    takeover: "Take over", giveback: "Give control back", pause: "Pause", resume: "Resume", stop: "Stop", paused: "Paused. The browser is waiting for you.", yours: "You are in control. Tap the picture to click.",
    typeHere: "Type into the page", send: "Send", back: "Back", pick: "Select from screen", picking: "Tap an item on the picture to add it to your message", close: "Close", step: "Picture after this step", now: "Back to live",
    failed: "That did not go through. Try again.",
  },
  si: {
    view: "Browser එක සජීවීව", live: "සජීවී", last: "අන්තිම පින්තූරය", starting: "පෞද්ගලික browser එකක් පටන් ගන්නවා…", opening: "වෙබ් අඩවිය විවෘත කරනවා…", first: "පළමු පින්තූරය ගන්නවා…",
    plan: "මගේ සැලැස්ම මෙන්න", start: "පටන් ගන්න", cancel: "එපා", ask: "මේ පියවරට ඉඩ දෙනවද?", approve: "ඉඩ දෙනවා", deny: "ඉඩ නොදෙන්න",
    handoff: "මේ පියවර ඔයා කරන්න ඕන", handoffNote: "පාලනය අරගෙන පින්තූරය උඩම කරලා, ආයෙත් පාලනය දෙන්න. ඔයා type කරන දේ chat එකට යන්නේවත් AI එකට text විදිහට පෙන්නන්නේවත් නැහැ.",
    takeover: "පාලනය ගන්න", giveback: "පාලනය ආපහු දෙන්න", pause: "නවත්තන්න", resume: "දිගටම කරන්න", stop: "අවසන් කරන්න", paused: "තාවකාලිකව නවතා ඇත. Browser එක ඔයා එනකම් ඉන්නවා.", yours: "පාලනය ඔයා ළඟයි. Click කරන්න පින්තූරය tap කරන්න.",
    typeHere: "Page එකේ type කරන්න", send: "යවන්න", back: "ආපහු", pick: "Screen එකෙන් තෝරන්න", picking: "ඔයාගේ message එකට දාන්න පින්තූරයේ දෙයක් tap කරන්න", close: "වසන්න", step: "මේ පියවරෙන් පස්සේ පින්තූරය", now: "සජීවී දසුනට",
    failed: "ඒක යැවුණේ නැහැ. නැවත උත්සාහ කරන්න.",
  },
};

function host(url: string | null): string {
  try { return url ? new URL(url).hostname : ""; } catch { return ""; }
}

async function loadPicture(path: string): Promise<string | null> {
  const response = await authenticatedFetch(path, { cache: "no-store" });
  return response.ok ? URL.createObjectURL(await response.blob()) : null;
}

/** The browser run inside the reply's timeline: its steps, the live screen, and the user's controls over it. */
export function BrowserLiveView({ jobId, lang, answered, onStatusChange }: { jobId: string; lang: "en" | "si"; answered: boolean; onStatusChange?: (jobId: string, status: string) => void }) {
  const ui = TEXT[lang];
  const [session, setSession] = useState<Session | null>(null);
  const [picture, setPicture] = useState<string | null>(null);
  const [past, setPast] = useState<{ index: number; src: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const shown = useRef(0);
  const url = useRef<string | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  useEffect(() => {
    let stopped = false;
    let finished = false;
    let busy = false;
    let timer: number | undefined;
    let misses = 0;
    shown.current = 0;
    async function poll() {
      // Nothing is asked while the app is in the background; the server then pauses the browser.
      if (busy || stopped || document.hidden) return;
      busy = true;
      window.clearTimeout(timer);
      try {
        const response = await authenticatedFetch(`/api/browser-agent?id=${jobId}`, { cache: "no-store" });
        if (response.ok) {
          const { session: next } = await response.json() as { session: Session };
          if (stopped) return;
          misses = 0;
          setSession(next);
          onStatusChangeRef.current?.(jobId, next.status);
          if (next.frameSeq > shown.current) {
            const source = await loadPicture(`/api/browser-agent?id=${jobId}&frame=1`);
            if (stopped) return;
            if (source) {
              // The old address is released only after the new picture has replaced it.
              const previous = url.current;
              url.current = source;
              setPicture(source);
              if (previous) window.setTimeout(() => URL.revokeObjectURL(previous), 1000);
              shown.current = next.frameSeq;
            }
          }
          finished = FINISHED.includes(next.status);
        } else if (response.status === 404) misses += 1;
      } catch { /* try again */ } finally { busy = false; }
      if (!stopped && !finished && misses < 8) timer = window.setTimeout(poll, POLL_MS);
    }
    const wake = () => { if (!document.hidden && !finished) void poll(); };
    document.addEventListener("visibilitychange", wake);
    void poll();
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", wake);
      window.clearTimeout(timer);
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = null;
    };
  }, [jobId]);

  async function act(action: Control, input?: UserInput): Promise<boolean> {
    if (action !== "input") setSending(true);
    setError("");
    let ok = false;
    try {
      const response = await authenticatedFetch("/api/browser-agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: jobId, action, input }) });
      ok = response.ok;
    } catch { /* shown below */ }
    if (!ok) setError(ui.failed);
    setSending(false);
    return ok;
  }

  async function showStep(index: number, shot: number) {
    if (past?.index === index) return closePast();
    const src = await loadPicture(`/api/browser-agent?id=${jobId}&shot=${shot}`).catch(() => null);
    if (!src) return setError(ui.failed);
    if (past) URL.revokeObjectURL(past.src);
    setPast({ index, src });
  }
  function closePast() {
    if (past) URL.revokeObjectURL(past.src);
    setPast(null);
  }

  function tapScreen(event: MouseEvent<HTMLDivElement>) {
    const area = event.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - area.left) / area.width));
    const y = Math.min(1, Math.max(0, (event.clientY - area.top) / area.height));
    if (session?.control === "user" && !past) void act("input", { type: "tap", x, y });
    else if (picking && session) {
      // The smallest box under the finger is the most exact match.
      const hit = session.elements
        .filter((item) => x >= item.box.x && x <= item.box.x + item.box.w && y >= item.box.y && y <= item.box.y + item.box.h)
        .sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h)[0];
      if (!hit) return;
      window.dispatchEvent(new CustomEvent(BROWSER_PICK_EVENT, { detail: `[${host(session.url)}: ${hit.tag}${hit.label ? ` "${hit.label}"` : ""}]` }));
      setPicking(false);
    } else setOpen(true);
  }

  const live = !session || !FINISHED.includes(session.status);
  const yours = session?.control === "user" && live;
  const stage = !session || session.status === "starting" ? ui.starting : !session.url ? ui.opening : ui.first;
  const shownPicture = past?.src ?? picture;
  const secondary = "inline-flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1 py-1.5 rounded-xl border border-edge bg-panel px-3 text-xs font-semibold text-ink disabled:opacity-50";
  const primary = "inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 text-sm font-semibold text-black disabled:opacity-50";

  return (
    <div className="mt-2 min-w-0" data-browser-run={session?.status ?? "loading"}>
      {session && (
        <ul className="space-y-1.5">
          {session.steps.map((step, index) => (
            <li key={`${index}-${step.label}`} className="flex min-w-0 items-start gap-2 text-sm leading-5" data-step-state={step.state}>
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                {step.state === "done" ? <Check className="h-4 w-4 text-emerald-400" aria-label="done" />
                  : step.state === "failed" ? <X className="h-4 w-4 text-rose-400" aria-label="failed" />
                    : step.state === "running" && live ? <Loader2 className="h-3.5 w-3.5 text-cyan motion-safe:animate-spin" aria-label="running" />
                      : <span className="h-3 w-3 rounded-full border border-amber-300" aria-label="waiting" />}
              </span>
              {step.shot ? (
                <button type="button" onClick={() => void showStep(index, step.shot!)} aria-label={`${step.label}. ${ui.step}`} aria-pressed={past?.index === index} className={`min-w-0 flex-1 break-words text-left underline decoration-edge decoration-dotted underline-offset-4 ${past?.index === index ? "text-cyan" : "text-ink"}`}>{step.label}</button>
              ) : <span className="min-w-0 flex-1 break-words text-ink">{step.label}</span>}
            </li>
          ))}
        </ul>
      )}

      <figure className={`mt-3 overflow-hidden rounded-2xl border border-edge bg-panel/60 ${live ? "kvx-live" : ""}`}>
        <figcaption className="flex items-center gap-2 border-b border-edge/70 px-3 py-2 text-[11px] text-ink-muted">
          <span className="flex shrink-0 gap-1" aria-hidden="true"><i className="h-2 w-2 rounded-full bg-rose-400/70" /><i className="h-2 w-2 rounded-full bg-amber-300/70" /><i className="h-2 w-2 rounded-full bg-emerald-400/70" /></span>
          <span className="flex min-w-0 flex-1 items-center gap-1.5 rounded-full bg-void/60 px-2.5 py-1">
            {session?.url ? <><Lock className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="truncate">{host(session.url)}</span></> : <><Globe className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="truncate">{ui.view}</span></>}
          </span>
          {past ? <button type="button" onClick={closePast} className="shrink-0 font-semibold text-cyan">{ui.now}</button>
            : live ? <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300"><i className="h-1.5 w-1.5 rounded-full bg-rose-400 motion-safe:animate-pulse" />{ui.live}</span>
              : <span className="shrink-0">{ui.last}</span>}
          {shownPicture && <button type="button" onClick={() => setOpen(true)} aria-label={ui.view} className="shrink-0"><Maximize2 className="h-3.5 w-3.5" /></button>}
        </figcaption>

        <div className="relative mx-auto" style={{ width: `min(100%, calc(62vh * ${SCREEN.w} / ${SCREEN.h}))`, aspectRatio: `${SCREEN.w} / ${SCREEN.h}` }}>
          {shownPicture ? (
            <div className={`absolute inset-0 ${yours || picking ? "cursor-crosshair" : "cursor-pointer"}`} onClick={tapScreen} data-browser-screen>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img key={shownPicture} src={shownPicture} alt={host(session?.url ?? null)} className="kvx-frame h-full w-full object-cover object-top" />
              {!past && live && session?.cursor && (
                <span key={session.cursor.at} style={{ left: `${session.cursor.x * 100}%`, top: `${session.cursor.y * 100}%` }} className="pointer-events-none absolute transition-all duration-500">
                  <span className="kvx-ripple" />
                  <MousePointerClick className="h-5 w-5 text-white drop-shadow-[0_0_4px_rgba(0,0,0,0.9)]" aria-hidden="true" />
                </span>
              )}
              {!past && picking && session?.elements.map((item, index) => (
                <span key={index} aria-hidden="true" className="pointer-events-none absolute rounded border border-cyan/80 bg-cyan/10" style={{ left: `${item.box.x * 100}%`, top: `${item.box.y * 100}%`, width: `${item.box.w * 100}%`, height: `${item.box.h * 100}%` }} />
              ))}
            </div>
          ) : (
            <div className="absolute inset-0 flex flex-col gap-3 p-4" data-browser-placeholder>
              <span className="kvx-skeleton h-8 rounded-lg" />
              <span className="kvx-skeleton h-28 rounded-xl" />
              <span className="kvx-skeleton h-3 w-4/5 rounded" />
              <span className="kvx-skeleton h-3 w-3/5 rounded" />
              <span className="grid grid-cols-2 gap-3"><span className="kvx-skeleton h-20 rounded-xl" /><span className="kvx-skeleton h-20 rounded-xl" /></span>
              {live && <span className="kvx-scan" />}
              {live && (
                <span className="absolute inset-0 flex flex-col items-center justify-center gap-3" role="status">
                  <span className="kvx-live flex h-14 w-14 items-center justify-center rounded-full bg-void/90"><Globe className="h-6 w-6 text-cyan motion-safe:animate-pulse" aria-hidden="true" /></span>
                  <span className="rounded-full bg-void/90 px-3 py-1.5 text-xs font-semibold text-ink">{stage}</span>
                </span>
              )}
            </div>
          )}
        </div>

        {live && session && session.pendingKind !== "plan" && (
          <div className="space-y-2 border-t border-edge/70 p-2">
            {yours ? (
              <>
                <p className="px-1 text-xs text-amber-300">{ui.yours}</p>
                <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (draft) void act("input", { type: "text", text: draft }).then((ok) => ok && setDraft("")); }}>
                  {/* Masked, because this is how passwords are typed during a sign-in. */}
                  <input type="password" autoComplete="off" value={draft} maxLength={500} onChange={(event) => setDraft(event.target.value)} placeholder={ui.typeHere} aria-label={ui.typeHere} className="min-h-10 min-w-0 flex-1 rounded-xl border border-edge bg-void px-3 text-sm text-ink" />
                  <button type="submit" className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-cyan text-black" aria-label={ui.send}><Send className="h-4 w-4" /></button>
                </form>
                <div className="flex gap-1.5">
                  <button type="button" className={secondary} aria-label="Enter" onClick={() => void act("input", { type: "key", key: "Enter" })}><CornerDownLeft className="h-4 w-4" /></button>
                  <button type="button" className={secondary} aria-label="Backspace" onClick={() => void act("input", { type: "key", key: "Backspace" })}><Delete className="h-4 w-4" /></button>
                  <button type="button" className={secondary} aria-label="Scroll up" onClick={() => void act("input", { type: "scroll", direction: "up" })}><ArrowUp className="h-4 w-4" /></button>
                  <button type="button" className={secondary} aria-label="Scroll down" onClick={() => void act("input", { type: "scroll", direction: "down" })}><ArrowDown className="h-4 w-4" /></button>
                  <button type="button" className={secondary} aria-label={ui.back} onClick={() => void act("input", { type: "back" })}><ArrowLeft className="h-4 w-4" /></button>
                </div>
                <button type="button" disabled={sending} onClick={() => void act("giveback")} className={`${primary} w-full`}><Check className="h-4 w-4" />{ui.giveback}</button>
              </>
            ) : (
              <>
                {session.paused && <p className="px-1 text-xs text-amber-300">{ui.paused}</p>}
                {picking && <p className="px-1 text-xs text-cyan">{ui.picking}</p>}
                <div className="flex gap-1.5">
                  <button type="button" disabled={sending} className={secondary} onClick={() => void act("takeover")}><Hand className="h-4 w-4" />{ui.takeover}</button>
                  {session.paused
                    ? <button type="button" disabled={sending} className={secondary} onClick={() => void act("resume")}><Play className="h-4 w-4" />{ui.resume}</button>
                    : <button type="button" disabled={sending} className={secondary} onClick={() => void act("pause")}><Pause className="h-4 w-4" />{ui.pause}</button>}
                  <button type="button" disabled={sending} className={`${secondary} text-rose-300`} onClick={() => void act("stop")}><Square className="h-3.5 w-3.5" />{ui.stop}</button>
                </div>
              </>
            )}
          </div>
        )}
        {session && !past && picture && session.elements.length > 0 && !yours && (
          <button type="button" onClick={() => setPicking((value) => !value)} aria-pressed={picking} className="flex min-h-10 w-full items-center justify-center gap-1.5 border-t border-edge/70 text-xs font-semibold text-cyan">
            <MousePointerClick className="h-4 w-4" />{picking ? ui.cancel : ui.pick}
          </button>
        )}
      </figure>

      {session?.pendingKind === "plan" && (
        <div className="mt-2 rounded-2xl border border-cyan/40 bg-cyan/10 p-3 text-sm text-ink" data-browser-plan>
          <p className="font-semibold">{ui.plan}</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs leading-5">{session.plan.map((step, index) => <li key={index} className="break-words">{step}</li>)}</ol>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={sending} onClick={() => void act("approve")} className={primary}><Play className="h-4 w-4" />{ui.start}</button>
            <button type="button" disabled={sending} onClick={() => void act("deny")} className={secondary}>{ui.cancel}</button>
          </div>
        </div>
      )}
      {session?.pendingKind === "handoff" && (
        <div className="mt-2 rounded-2xl border border-amber-300/40 bg-amber-300/10 p-3 text-sm text-ink" data-browser-handoff>
          <p className="font-semibold">{ui.handoff}</p>
          <p className="mt-1 break-words text-xs">{session.pending}</p>
          <p className="mt-1 text-xs text-ink-muted">{ui.handoffNote}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={sending} onClick={() => void act("takeover")} className={primary}><Hand className="h-4 w-4" />{ui.takeover}</button>
            <button type="button" disabled={sending} onClick={() => void act("deny")} className={secondary}>{ui.cancel}</button>
          </div>
        </div>
      )}
      {session?.pendingKind === "action" && (
        <div className="mt-2 rounded-2xl border border-amber-300/40 bg-amber-300/10 p-3 text-sm text-ink">
          <p className="font-semibold">{ui.ask}</p>
          <p className="mt-1 break-words text-xs text-ink-muted">{session.pending}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={sending} onClick={() => void act("approve")} className={primary}>{ui.approve}</button>
            <button type="button" disabled={sending} onClick={() => void act("deny")} className={secondary}>{ui.deny}</button>
          </div>
        </div>
      )}
      {error && <p className="mt-1 text-xs text-rose-300" role="alert">{error}</p>}

      {/* When the reply itself already gave the result, it is not repeated here. */}
      {session && !answered && session.answer && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-ink" data-browser-answer="true">{session.answer}</p>}

      {open && shownPicture && (
        <div className="fixed inset-0 z-[80] flex flex-col bg-black/90" role="dialog" aria-modal="true" onClick={() => setOpen(false)}>
          <button type="button" className="m-3 inline-flex h-10 w-10 items-center justify-center self-end rounded-full bg-white/10 text-white" aria-label={ui.close}><X className="h-5 w-5" /></button>
          <div className="min-h-0 flex-1 overflow-auto px-3 pb-6">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={shownPicture} alt={host(session?.url ?? null)} className="mx-auto h-auto max-w-full rounded-lg" />
          </div>
        </div>
      )}
    </div>
  );
}
