"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent, type TouchEvent } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown, ArrowUp, Bookmark, ChevronLeft, ChevronRight, CornerDownLeft, Delete, Download, Eye, EyeOff, FileSpreadsheet,
  History, Keyboard, Loader2, Monitor, MousePointerClick, Pause, Play, Send, Smartphone, Square, Trash2, X,
} from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";
import { supabase } from "@/lib/supabase";
import { BROWSER_PICK_EVENT, type TabInfo, type UserInput } from "@/lib/browserActions";

interface Box { x: number; y: number; w: number; h: number }
interface SessionStep { label: string; state: "running" | "done" | "failed" | "waiting"; shot?: number }
interface RealtimeConfig { url: string; anonKey: string; topic: string }
interface Session {
  status: "starting" | "running" | "waiting_approval" | "done" | "failed" | "cancelled";
  steps: SessionStep[];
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
  createdAt?: string | null;
  updatedAt?: string | null;
  realtime?: RealtimeConfig;
}
type Control = "approve" | "deny" | "pause" | "resume" | "stop" | "takeover" | "giveback" | "input";
type ViewportMode = "mobile" | "desktop";

const POLL_MS = 650;
const FINISHED = ["done", "failed", "cancelled"];

const TEXT = {
  en: {
    browser: "Browser", yours: "You are in control", connecting: "Connecting to live view...",
    takeover: "Take control", giveback: "Resume task", history: "View history", stop: "Stop", pause: "Pause", resume: "Resume",
    plan: "Here is my plan", start: "Start", cancel: "Cancel", ask: "Allow this step?", approve: "Approve", deny: "Don't allow",
    handoff: "This step needs you", handoffNote: "Take control, do it, then press Resume task. What you type is not put in the chat.",
    paused: "Paused", keyboard: "Keyboard", typeHere: "Type into the page", goUrl: "Go to https:// address", send: "Send",
    back: "Back", forward: "Forward", showText: "Show text", hideText: "Hide text", mobile: "Mobile view", desktop: "Desktop view",
    pick: "Select from screen", picking: "Tap an item on the picture to add it to your message",
    close: "Close", step: "Picture after this step", replay: "Replay", stopReplay: "Stop replay", exportMd: "Report", exportXlsx: "Excel",
    saveLogin: "Save login", loginSaved: "Login saved", clearLogin: "Clear login", tab: "Tab",
    failed: "That did not go through. Try again.",
  },
  si: {
    browser: "Browser", yours: "පාලනය ඔයා ළඟයි", connecting: "සජීවී දසුනට සම්බන්ධ වෙනවා...",
    takeover: "පාලනය ගන්න", giveback: "Task එක දිගටම කරන්න", history: "History බලන්න", stop: "අවසන් කරන්න", pause: "නවත්තන්න", resume: "දිගටම කරන්න",
    plan: "මගේ සැලැස්ම මෙන්න", start: "පටන් ගන්න", cancel: "එපා", ask: "මේ පියවරට ඉඩ දෙනවද?", approve: "ඉඩ දෙනවා", deny: "ඉඩ නොදෙන්න",
    handoff: "මේ පියවර ඔයා කරන්න ඕන", handoffNote: "පාලනය අරගෙන ඒක කරලා, “Task එක දිගටම කරන්න” ඔබන්න. ඔයා type කරන දේ chat එකට යන්නේ නැහැ.",
    paused: "නවතා ඇත", keyboard: "Keyboard", typeHere: "Page එකේ type කරන්න", goUrl: "https:// address එකකට යන්න", send: "යවන්න",
    back: "ආපහු", forward: "ඉදිරියට", showText: "අකුරු පෙන්වන්න", hideText: "අකුරු සඟවන්න", mobile: "Mobile දසුන", desktop: "Desktop දසුන",
    pick: "Screen එකෙන් තෝරන්න", picking: "ඔයාගේ message එකට දාන්න පින්තූරයේ දෙයක් tap කරන්න",
    close: "වසන්න", step: "මේ පියවරෙන් පස්සේ පින්තූරය", replay: "Replay", stopReplay: "Replay නවතන්න", exportMd: "Report", exportXlsx: "Excel",
    saveLogin: "Login save කරන්න", loginSaved: "Login save වුණා", clearLogin: "Login මකන්න", tab: "Tab",
    failed: "ඒක යැවුණේ නැහැ. නැවත උත්සාහ කරන්න.",
  },
};

function host(url: string | null): string {
  try { return url ? new URL(url).hostname : ""; } catch { return ""; }
}

function originOf(url: string | null): string {
  try { return url ? new URL(url).origin : ""; } catch { return ""; }
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function base64ToBlobUrl(data: string, mime: string): string | null {
  try {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: mime === "image/webp" ? "image/webp" : "image/jpeg" }));
  } catch {
    return null;
  }
}

async function loadPicture(path: string): Promise<string | null> {
  const response = await authenticatedFetch(path, { cache: path.includes("shot=") ? "default" : "no-store" });
  return response.ok ? URL.createObjectURL(await response.blob()) : null;
}

/** Decodes an object URL offscreen so the active frame never flashes blank during swaps. */
function decodeOffscreen(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = src;
  });
}

function StepThumb({ jobId, shot, label, active, onClick }: { jobId: string; shot: number; label: string; active: boolean; onClick: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    void loadPicture(`/api/browser-agent?id=${jobId}&shot=${shot}`).then((loaded) => {
      if (cancelled || !loaded) { if (loaded) URL.revokeObjectURL(loaded); return; }
      objectUrl = loaded;
      setSrc(loaded);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [jobId, shot]);

  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      className={`group relative flex h-12 w-16 shrink-0 flex-col overflow-hidden rounded-lg border text-left transition ${active ? "border-cyan ring-1 ring-cyan" : "border-edge/70 hover:border-cyan/60"} bg-void/70`}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={label} className="h-full w-full object-cover object-top" />
      ) : (
        <span className="kvx-skeleton h-full w-full" />
      )}
      <span className="absolute inset-x-0 bottom-0 truncate bg-black/75 px-1 py-0.5 text-[9px] font-medium text-white">{label}</span>
    </button>
  );
}

/** The browser run inside the reply's timeline: a plain picture card, a full-screen live view and a history page. */
export function BrowserLiveView({ jobId, lang, answered, onStatusChange }: { jobId: string; lang: "en" | "si"; answered: boolean; onStatusChange?: (jobId: string, status: string) => void }) {
  const ui = TEXT[lang];
  const [session, setSession] = useState<Session | null>(null);
  const [picture, setPicture] = useState<string | null>(null);
  const [past, setPast] = useState<{ index: number; src: string } | null>(null);
  const [screen, setScreen] = useState<"closed" | "live" | "history">("closed");
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const [urlDraft, setUrlDraft] = useState("");
  const [maskInput, setMaskInput] = useState(true);
  const [keyboard, setKeyboard] = useState(false);
  const [viewport, setViewport] = useState<ViewportMode>("mobile");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [tapRipple, setTapRipple] = useState<{ x: number; y: number; at: number } | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [savedOrigins, setSavedOrigins] = useState<{ available: boolean; origins: string[] }>({ available: false, origins: [] });
  const [loginSavedFlash, setLoginSavedFlash] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const shownSeq = useRef(0);
  const wsLastAt = useRef(0);
  const wsActiveTopic = useRef<string | null>(null);
  const fetchingFrame = useRef(false);
  const pendingSeq = useRef(0);
  const activeObjectUrl = useRef<string | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const swapPicture = useCallback(async (objectUrl: string, isStopped: () => boolean) => {
    const decoded = await decodeOffscreen(objectUrl);
    if (isStopped() || !decoded) {
      URL.revokeObjectURL(objectUrl);
      return false;
    }
    const previous = activeObjectUrl.current;
    activeObjectUrl.current = objectUrl;
    setPicture(objectUrl);
    if (previous) window.setTimeout(() => URL.revokeObjectURL(previous), 600);
    return true;
  }, []);

  const pullFrame = useCallback(async (seq: number, isStopped: () => boolean) => {
    if (seq <= shownSeq.current) return;
    // Skip redundant DB frame fetches when Realtime WebSocket is actively delivering frames.
    if (Date.now() - wsLastAt.current < 3000) return;
    pendingSeq.current = Math.max(pendingSeq.current, seq);
    if (fetchingFrame.current) return;
    fetchingFrame.current = true;
    try {
      while (!isStopped() && pendingSeq.current > shownSeq.current) {
        const targetSeq = pendingSeq.current;
        const source = await loadPicture(`/api/browser-agent?id=${jobId}&frame=1`);
        if (isStopped()) { if (source) URL.revokeObjectURL(source); return; }
        if (!source) break;
        const ok = await swapPicture(source, isStopped);
        if (ok) shownSeq.current = targetSeq;
      }
    } catch {
      // Retry on the next session update.
    } finally {
      fetchingFrame.current = false;
    }
  }, [jobId, swapPicture]);

  useEffect(() => {
    if (session?.pendingKind === "handoff") setMaskInput(true);
  }, [session?.pendingKind]);

  useEffect(() => {
    if (screen === "closed") return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [screen]);

  // Load saved login origins (gracefully silent if table migration is not run yet).
  useEffect(() => {
    if (!session || session.control !== "user") return;
    let cancelled = false;
    void authenticatedFetch("/api/browser-agent/saved-session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { available?: boolean; origins?: Array<{ origin: string }> } | null) => {
        if (cancelled || !data) return;
        setSavedOrigins({
          available: data.available === true,
          origins: Array.isArray(data.origins) ? data.origins.map((o) => o.origin) : [],
        });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [session?.control]);

  // Live elapsed timer while session is active.
  useEffect(() => {
    if (!session || FINISHED.includes(session.status)) return;
    const origin = session.createdAt ? Date.parse(session.createdAt) : Date.now();
    const tick = () => setElapsedMs(Math.max(0, Date.now() - (Number.isFinite(origin) ? origin : Date.now())));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [session?.createdAt, session?.status]);

  // Supabase Realtime Broadcast subscriber (fast WebSocket frame push — zero DB reads per frame).
  useEffect(() => {
    const topic = session?.realtime?.topic;
    if (!topic || wsActiveTopic.current === topic || (session && FINISHED.includes(session.status))) return;
    wsActiveTopic.current = topic;
    let stopped = false;
    const channel = supabase.channel(topic);
    channel
      .on("broadcast", { event: "frame" }, (msg: { payload?: { data?: string; mime?: string; tabs?: TabInfo[]; url?: string } }) => {
        if (stopped) return;
        const payload = msg?.payload;
        if (!payload || typeof payload.data !== "string") return;
        const url = base64ToBlobUrl(payload.data, payload.mime || "image/jpeg");
        if (!url) return;
        wsLastAt.current = Date.now();
        if (Array.isArray(payload.tabs)) setTabs(payload.tabs);
        void swapPicture(url, () => stopped);
      })
      .on("broadcast", { event: "meta" }, (msg: { payload?: { tabs?: TabInfo[]; savedLogin?: boolean } }) => {
        if (stopped) return;
        if (Array.isArray(msg?.payload?.tabs)) setTabs(msg.payload.tabs);
        if (msg?.payload?.savedLogin) {
          setLoginSavedFlash(true);
          window.setTimeout(() => setLoginSavedFlash(false), 2500);
        }
      })
      .subscribe();
    return () => {
      stopped = true;
      wsActiveTopic.current = null;
      void supabase.removeChannel(channel);
    };
  }, [session?.realtime?.topic, session?.status, swapPicture]);

  // SSE-first session stream with automatic reconnect + polling fallback.
  useEffect(() => {
    let stopped = false;
    let finished = false;
    let controller: AbortController | null = null;
    let pollTimer: number | undefined;
    let sseFailures = 0;

    shownSeq.current = 0;
    pendingSeq.current = 0;

    const applySession = (next: Session) => {
      if (stopped) return;
      setSession(next);
      onStatusChangeRef.current?.(jobId, next.status);
      if (next.frameSeq > shownSeq.current) void pullFrame(next.frameSeq, () => stopped);
      if (FINISHED.includes(next.status)) finished = true;
    };

    const startPolling = async () => {
      let misses = 0;
      const poll = async () => {
        if (stopped || finished || document.hidden) return;
        try {
          const response = await authenticatedFetch(`/api/browser-agent?id=${jobId}`, { cache: "no-store" });
          if (response.ok) {
            const { session: next } = await response.json() as { session: Session };
            misses = 0;
            applySession(next);
          } else if (response.status === 404) misses += 1;
        } catch { /* retry */ }
        if (!stopped && !finished && misses < 10) pollTimer = window.setTimeout(poll, POLL_MS);
      };
      await poll();
    };

    const connectSse = async () => {
      if (stopped || finished || document.hidden) return;
      controller = new AbortController();
      try {
        const response = await authenticatedFetch(`/api/browser-agent/stream?id=${jobId}`, {
          cache: "no-store",
          signal: controller.signal,
          headers: { Accept: "text/event-stream" },
        });
        if (!response.ok || !response.body) throw new Error("SSE unavailable");
        sseFailures = 0;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done || stopped) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary = buffer.indexOf("\n\n");
          while (boundary >= 0) {
            const block = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf("\n\n");
            let eventName = "message";
            let dataLine = "";
            for (const line of block.split("\n")) {
              if (line.startsWith("event:")) eventName = line.slice(6).trim();
              else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
            }
            if (eventName === "session" && dataLine) {
              try {
                const payload = JSON.parse(dataLine) as { session?: Session };
                if (payload.session) applySession(payload.session);
              } catch { /* ignore malformed event */ }
            } else if (eventName === "end") {
              finished = true;
            }
          }
        }
        if (!stopped && !finished && !document.hidden) {
          pollTimer = window.setTimeout(() => { void connectSse(); }, 150);
        }
      } catch {
        if (stopped || finished || document.hidden) return;
        sseFailures += 1;
        if (sseFailures >= 2) void startPolling();
        else pollTimer = window.setTimeout(() => { void connectSse(); }, 600);
      }
    };

    const onVisibility = () => {
      if (!document.hidden && !finished && !stopped) {
        controller?.abort();
        window.clearTimeout(pollTimer);
        if (sseFailures >= 2) void startPolling();
        else void connectSse();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    void connectSse();

    return () => {
      stopped = true;
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearTimeout(pollTimer);
      if (activeObjectUrl.current) URL.revokeObjectURL(activeObjectUrl.current);
      activeObjectUrl.current = null;
    };
  }, [jobId, pullFrame]);

  // Replay slideshow across saved step screenshots.
  const shotSteps = (session?.steps ?? []).map((step, index) => ({ step, index })).filter((entry) => Boolean(entry.step.shot));
  useEffect(() => {
    if (!replaying || shotSteps.length === 0) return;
    let cursor = 0;
    let cancelled = false;
    const stepNext = async () => {
      if (cancelled) return;
      const entry = shotSteps[cursor];
      if (!entry) { setReplaying(false); return; }
      const src = await loadPicture(`/api/browser-agent?id=${jobId}&shot=${entry.step.shot!}`).catch(() => null);
      if (cancelled) { if (src) URL.revokeObjectURL(src); return; }
      if (src) {
        setPast((prev) => {
          if (prev) URL.revokeObjectURL(prev.src);
          return { index: entry.index, src };
        });
      }
      cursor += 1;
      if (cursor < shotSteps.length) timer = window.setTimeout(() => { void stepNext(); }, 1350);
      else timer = window.setTimeout(() => { if (!cancelled) setReplaying(false); }, 1350);
    };
    let timer = window.setTimeout(() => { void stepNext(); }, 50);
    return () => { cancelled = true; window.clearTimeout(timer); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replaying, jobId]);

  async function act(action: Control, input?: UserInput): Promise<boolean> {
    if (action !== "input") setSending(true);
    setError("");
    let ok = false;
    try {
      const response = await authenticatedFetch("/api/browser-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: jobId, action, input }),
      });
      ok = response.ok;
    } catch { /* shown below */ }
    if (!ok) setError(ui.failed);
    setSending(false);
    return ok;
  }

  async function toggleViewport() {
    const next: ViewportMode = viewport === "mobile" ? "desktop" : "mobile";
    setViewport(next);
    if (!await act("input", { type: "viewport", mode: next })) setViewport(viewport);
  }

  async function showStep(index: number, shot: number) {
    setReplaying(false);
    if (past?.index === index) return closePast();
    const src = await loadPicture(`/api/browser-agent?id=${jobId}&shot=${shot}`).catch(() => null);
    if (!src) return setError(ui.failed);
    if (past) URL.revokeObjectURL(past.src);
    setPast({ index, src });
  }
  function closePast() {
    setReplaying(false);
    if (past) URL.revokeObjectURL(past.src);
    setPast(null);
  }

  function tapScreen(event: MouseEvent<HTMLDivElement>) {
    if (swiped.current) { swiped.current = false; return; }
    const area = event.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - area.left) / area.width));
    const y = Math.min(1, Math.max(0, (event.clientY - area.top) / area.height));
    if (session?.control === "user") {
      // Shown at once, without waiting for the round trip.
      const at = Date.now();
      setTapRipple({ x, y, at });
      window.setTimeout(() => setTapRipple((prev) => (prev?.at === at ? null : prev)), 750);
      void act("input", { type: "tap", x, y });
    } else if (picking && session) {
      const hit = session.elements
        .filter((item) => x >= item.box.x && x <= item.box.x + item.box.w && y >= item.box.y && y <= item.box.y + item.box.h)
        .sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h)[0];
      if (!hit) return;
      window.dispatchEvent(new CustomEvent(BROWSER_PICK_EVENT, { detail: `[${host(session.url)}: ${hit.tag}${hit.label ? ` "${hit.label}"` : ""}]` }));
      setPicking(false);
      setScreen("closed");
    }
  }

  // A vertical swipe on the picture scrolls the page while the user is in control.
  function touchBegin(event: TouchEvent<HTMLDivElement>) {
    swiped.current = false;
    const touch = event.touches[0];
    touchStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
  }
  function touchFinish(event: TouchEvent<HTMLDivElement>) {
    const from = touchStart.current;
    const touch = event.changedTouches[0];
    touchStart.current = null;
    if (!from || !touch || session?.control !== "user") return;
    const dy = touch.clientY - from.y;
    if (Math.abs(dy) < 40 || Math.abs(dy) < Math.abs(touch.clientX - from.x)) return;
    swiped.current = true;
    void act("input", { type: "scroll", direction: dy > 0 ? "up" : "down" });
  }

  function submitUrl() {
    const trimmed = urlDraft.trim();
    if (!trimmed) return;
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    void act("input", { type: "goto", url: normalized }).then((ok) => { if (ok) setUrlDraft(""); });
  }

  // Taking over always lands on the live view, where the user can actually touch the page.
  async function takeControl() {
    closePast();
    setPicking(false);
    setScreen("live");
    await act("takeover");
  }
  function closeScreen() {
    closePast();
    setPicking(false);
    setKeyboard(false);
    setScreen("closed");
  }

  function exportMarkdown() {
    if (!session) return;
    const lines = [
      `# KYVORIX Browser Report`,
      `- **Status:** ${session.status}`,
      `- **Final URL:** ${session.url ?? "—"}`,
      `- **Elapsed:** ${formatElapsed(elapsedMs)}`,
      "",
      "## Steps",
      ...session.steps.map((s, i) => `${i + 1}. [${s.state}] ${s.label}`),
      ...(session.answer ? ["", "## Result", session.answer] : []),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `kyvorix-browser-${(host(session.url) || "report").replace(/[^a-z0-9.-]/gi, "_")}.md`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  async function exportExcel() {
    setExporting(true);
    try {
      const res = await authenticatedFetch(`/api/browser-agent/export?id=${jobId}`, { cache: "no-store" });
      if (!res.ok) { setError(ui.failed); return; }
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `kyvorix-browser-${(host(session?.url ?? null) || "session").replace(/[^a-z0-9.-]/gi, "_")}.xlsx`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    } catch {
      setError(ui.failed);
    } finally {
      setExporting(false);
    }
  }

  async function clearSavedLogin(origin: string) {
    try {
      const res = await authenticatedFetch(`/api/browser-agent/saved-session?origin=${encodeURIComponent(origin)}`, { method: "DELETE" });
      if (res.ok) setSavedOrigins((prev) => ({ ...prev, origins: prev.origins.filter((o) => o !== origin) }));
    } catch { /* ignore */ }
  }

  const live = !session || !FINISHED.includes(session.status);
  const yours = session?.control === "user" && live;
  const planning = session?.pendingKind === "plan";
  const canAct = live && Boolean(session) && !planning;
  const activeOrigin = originOf(session?.url ?? null);
  const hasSavedLogin = Boolean(activeOrigin && savedOrigins.origins.includes(activeOrigin));
  // Before the first page opens the runner only has an empty white tab to show.
  const shot = session?.url === "about:blank" ? null : picture;
  const connecting = live && !shot && !planning;

  const blue = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-blue-600 px-6 text-sm font-semibold text-white disabled:opacity-50";
  const plain = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-edge bg-panel px-6 text-sm font-semibold text-ink disabled:opacity-50";
  const round = "inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-edge bg-panel text-ink disabled:opacity-40";
  const icon = "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink disabled:opacity-40";

  const frame = (source: string) => (
    <div className={`relative w-full select-none ${yours || picking ? "cursor-crosshair" : ""}`} onClick={tapScreen} onTouchStart={touchBegin} onTouchEnd={touchFinish} style={yours ? { touchAction: "none" } : undefined} data-browser-screen>
      {/* No key on img: a remount would flash blank between live frames. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={source} alt={host(session?.url ?? null)} draggable={false} className="kvx-frame-smooth mx-auto block h-auto w-full" />
      {tapRipple && !past && (
        <span key={tapRipple.at} style={{ left: `${tapRipple.x * 100}%`, top: `${tapRipple.y * 100}%` }} className="pointer-events-none absolute"><span className="kvx-ripple" /></span>
      )}
      {!past && live && !yours && session?.cursor && (
        <span key={session.cursor.at} style={{ left: `${session.cursor.x * 100}%`, top: `${session.cursor.y * 100}%` }} className="pointer-events-none absolute">
          <span className="kvx-ripple" />
          <MousePointerClick className="h-5 w-5 text-white drop-shadow-[0_0_4px_rgba(0,0,0,0.9)]" aria-hidden="true" />
        </span>
      )}
      {!past && picking && session?.elements.map((item, index) => (
        <span key={index} aria-hidden="true" className="pointer-events-none absolute rounded border border-blue-500 bg-blue-500/15" style={{ left: `${item.box.x * 100}%`, top: `${item.box.y * 100}%`, width: `${item.box.w * 100}%`, height: `${item.box.h * 100}%` }} />
      ))}
    </div>
  );

  const connectingPill = (
    <span className="inline-flex items-center gap-2 rounded-full bg-black/75 px-4 py-2 text-sm font-medium text-white" role="status">
      <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{ui.connecting}
    </span>
  );

  // What the run is waiting on the user for. Shown in the chat and in the live view, so neither is a dead end.
  const question = session && live ? (
    session.pendingKind === "plan" ? (
      <div className="rounded-2xl border border-edge bg-panel p-3 text-sm text-ink" data-browser-plan>
        <p className="font-semibold">{ui.plan}</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs leading-5">{session.plan.map((step, index) => <li key={index} className="break-words">{step}</li>)}</ol>
        <div className="mt-3 flex gap-2">
          <button type="button" disabled={sending} onClick={() => void act("approve")} className={blue}>{ui.start}</button>
          <button type="button" disabled={sending} onClick={() => void act("deny")} className={plain}>{ui.cancel}</button>
        </div>
      </div>
    ) : session.pendingKind === "handoff" ? (
      <div className="rounded-2xl border border-amber-400/50 bg-panel p-3 text-sm text-ink" data-browser-handoff>
        <p className="font-semibold">{ui.handoff}</p>
        <p className="mt-1 break-words text-xs">{session.pending}</p>
        <p className="mt-1 text-xs text-ink-muted">{ui.handoffNote}</p>
        <button type="button" disabled={sending} onClick={() => void act("deny")} className="mt-2 text-xs font-semibold text-ink-muted underline underline-offset-4">{ui.cancel}</button>
      </div>
    ) : session.pendingKind === "action" ? (
      <div className="rounded-2xl border border-amber-400/50 bg-panel p-3 text-sm text-ink">
        <p className="font-semibold">{ui.ask}</p>
        <p className="mt-1 break-words text-xs text-ink-muted">{session.pending}</p>
        <div className="mt-3 flex gap-2">
          <button type="button" disabled={sending} onClick={() => void act("approve")} className={blue}>{ui.approve}</button>
          <button type="button" disabled={sending} onClick={() => void act("deny")} className={plain}>{ui.deny}</button>
        </div>
      </div>
    ) : null
  ) : null;

  const stepRows = (withPictures: boolean) => session && (
    <ul>
      {session.steps.map((step, index) => (
        <li key={`${index}-${step.label}`} className="relative flex min-w-0 items-start gap-3 pb-3 text-sm leading-5 last:pb-0" data-step-state={step.state}>
          {index < session.steps.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[9px] top-6 w-px bg-edge" />}
          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
            {step.state === "running" && live ? <Loader2 className="h-4 w-4 text-ink-muted motion-safe:animate-spin" aria-label="running" />
              : step.state === "failed" ? <X className="h-4 w-4 text-rose-400" aria-label="failed" />
                : <Monitor className="h-4 w-4 text-ink-muted" aria-label={step.state} />}
          </span>
          {withPictures && step.shot ? (
            <button type="button" onClick={() => void showStep(index, step.shot!)} aria-label={`${ui.step}: ${step.label}`} className={`min-w-0 flex-1 break-words text-left underline underline-offset-4 ${past?.index === index ? "text-blue-400" : "text-ink"}`}>{step.label}</button>
          ) : <span className="min-w-0 flex-1 break-words text-ink">{step.label}</span>}
        </li>
      ))}
    </ul>
  );

  const overlay = screen !== "closed" && typeof document !== "undefined" ? createPortal(
    <div className="fixed inset-0 z-[90] flex flex-col bg-void text-ink" role="dialog" aria-modal="true" aria-label={ui.browser} data-browser-full={screen}>
      <header className="flex shrink-0 items-center gap-1 px-2 py-2">
        <button type="button" className={icon} aria-label={ui.close} onClick={() => (screen === "history" && live ? (closePast(), setScreen("live")) : closeScreen())}>
          {yours && screen === "live" ? <X className="h-5 w-5" /> : <ChevronLeft className="h-6 w-6" />}
        </button>
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{screen === "history" ? ui.history : yours ? ui.yours : ui.browser}</h2>
        {screen === "live" && yours && (
          <>
            <button type="button" className={icon} aria-label={ui.back} onClick={() => void act("input", { type: "back" })}><ChevronLeft className="h-5 w-5" /></button>
            <button type="button" className={icon} aria-label={ui.forward} onClick={() => void act("input", { type: "forward" })}><ChevronRight className="h-5 w-5" /></button>
          </>
        )}
        {screen === "live" && canAct && !yours && (
          <>
            {shot && session!.elements.length > 0 && (
              <button type="button" className={`${icon} ${picking ? "bg-blue-600 text-white" : ""}`} aria-label={ui.pick} aria-pressed={picking} onClick={() => setPicking((value) => !value)}><MousePointerClick className="h-5 w-5" /></button>
            )}
            <button type="button" disabled={sending} className={icon} aria-label={session!.paused ? ui.resume : ui.pause} onClick={() => void act(session!.paused ? "resume" : "pause")}>
              {session!.paused ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />}
            </button>
            <button type="button" disabled={sending} className={`${icon} text-rose-400`} aria-label={ui.stop} onClick={() => void act("stop")}><Square className="h-4 w-4" /></button>
          </>
        )}
      </header>

      {screen === "live" && tabs.length > 1 && (
        <div className="flex shrink-0 gap-1.5 overflow-x-auto px-3 pb-2">
          {tabs.map((tab) => (
            <button key={tab.i} type="button" title={tab.url} onClick={() => void act("input", { type: "tab", index: tab.i })} className={`max-w-[10rem] shrink-0 truncate rounded-full border px-3 py-1 text-xs ${tab.active ? "border-blue-500 text-ink" : "border-edge text-ink-muted"}`}>
              {host(tab.url) || `${ui.tab} ${tab.i + 1}`}
            </button>
          ))}
        </div>
      )}

      {screen === "history" ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {past && <div className="mb-4 overflow-hidden rounded-xl border-2 border-blue-500">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={past.src} alt={ui.step} className="block h-auto w-full" /></div>}
          {stepRows(true)}
          <div className="mt-4 flex flex-wrap gap-2">
            {(session?.steps.filter((step) => step.shot).length ?? 0) > 1 && (
              <button type="button" onClick={() => (replaying ? closePast() : setReplaying(true))} className={plain}>
                {replaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}{replaying ? ui.stopReplay : ui.replay}
              </button>
            )}
            <button type="button" onClick={exportMarkdown} className={plain}><Download className="h-4 w-4" />{ui.exportMd}</button>
            <button type="button" disabled={exporting} onClick={() => void exportExcel()} className={plain}><FileSpreadsheet className="h-4 w-4" />{ui.exportXlsx}</button>
          </div>
        </div>
      ) : (
        <>
          <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
            {shot ? <div className="my-auto w-full">{frame(shot)}</div> : <div className="flex flex-1 items-center justify-center">{connecting ? connectingPill : null}</div>}
            {picking && <p className="px-4 py-2 text-center text-xs text-blue-400">{ui.picking}</p>}
            {session?.paused && live && <p className="px-4 py-2 text-center text-xs text-amber-400">{ui.paused}</p>}
          </div>

          <div className="shrink-0 space-y-2 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
            {error && <p className="text-xs text-rose-400" role="alert">{error}</p>}
            {!yours && question}
            {yours && keyboard && (
              <div className="space-y-2">
                <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (draft) void act("input", { type: "text", text: draft }).then((ok) => ok && setDraft("")); }}>
                  <div className="relative flex min-w-0 flex-1 items-center">
                    <input type={maskInput ? "password" : "text"} autoComplete="off" value={draft} maxLength={500} onChange={(event) => setDraft(event.target.value)} placeholder={ui.typeHere} aria-label={ui.typeHere} className="min-h-11 min-w-0 flex-1 rounded-full border border-edge bg-panel pl-4 pr-10 text-base text-ink" />
                    <button type="button" onClick={() => setMaskInput((value) => !value)} aria-label={maskInput ? ui.showText : ui.hideText} className="absolute right-2 inline-flex h-8 w-8 items-center justify-center text-ink-muted">
                      {maskInput ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                    </button>
                  </div>
                  <button type="submit" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white" aria-label={ui.send}><Send className="h-4 w-4" /></button>
                </form>
                <form onSubmit={(event) => { event.preventDefault(); submitUrl(); }}>
                  <input type="url" inputMode="url" value={urlDraft} onChange={(event) => setUrlDraft(event.target.value)} placeholder={ui.goUrl} aria-label={ui.goUrl} className="min-h-11 w-full rounded-full border border-edge bg-panel px-4 text-base text-ink" />
                </form>
                <div className="flex justify-between gap-2">
                  <button type="button" className={round} aria-label="Enter" onClick={() => void act("input", { type: "key", key: "Enter" })}><CornerDownLeft className="h-4 w-4" /></button>
                  <button type="button" className={round} aria-label="Backspace" onClick={() => void act("input", { type: "key", key: "Backspace" })}><Delete className="h-4 w-4" /></button>
                  <button type="button" className={round} aria-label="Scroll up" onClick={() => void act("input", { type: "scroll", direction: "up" })}><ArrowUp className="h-4 w-4" /></button>
                  <button type="button" className={round} aria-label="Scroll down" onClick={() => void act("input", { type: "scroll", direction: "down" })}><ArrowDown className="h-4 w-4" /></button>
                  <button type="button" className={round} aria-label={viewport === "mobile" ? ui.desktop : ui.mobile} onClick={() => void toggleViewport()}>{viewport === "mobile" ? <Monitor className="h-4 w-4" /> : <Smartphone className="h-4 w-4" />}</button>
                </div>
                {savedOrigins.available && activeOrigin && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void act("input", { type: "save_login" })} className={plain}><Bookmark className="h-4 w-4" />{loginSavedFlash ? ui.loginSaved : ui.saveLogin}</button>
                    {hasSavedLogin && <button type="button" onClick={() => void clearSavedLogin(activeOrigin)} className={plain}><Trash2 className="h-4 w-4" />{ui.clearLogin}</button>}
                  </div>
                )}
              </div>
            )}
            {yours ? (
              <div className="flex items-center gap-3">
                <button type="button" disabled={sending} className={round} aria-label={ui.stop} onClick={() => void act("stop")}><Square className="h-4 w-4" /></button>
                <button type="button" disabled={sending} onClick={() => void act("giveback").then((ok) => { if (ok) setKeyboard(false); })} className={`${blue} flex-1`}>{ui.giveback}</button>
                <button type="button" className={`${round} ${keyboard ? "bg-blue-600 text-white" : ""}`} aria-label={ui.keyboard} aria-pressed={keyboard} onClick={() => setKeyboard((value) => !value)}><Keyboard className="h-5 w-5" /></button>
              </div>
            ) : (
              <>
                {canAct && <button type="button" disabled={sending} onClick={() => void takeControl()} className={`${blue} w-full`}>{ui.takeover}</button>}
                <button type="button" onClick={() => { setPicking(false); setScreen("history"); }} className={`${plain} w-full`}>{ui.history}</button>
              </>
            )}
          </div>
        </>
      )}
    </div>,
    document.body,
  ) : null;

  return (
    <div className="mt-2 min-w-0" data-browser-run={session?.status ?? "loading"}>
      {stepRows(false)}

      <div className="mt-3 rounded-3xl border border-edge bg-panel p-3">
        <div className="relative">
          <button type="button" onClick={() => setScreen("live")} aria-label={ui.browser} className="block aspect-[4/3] w-full overflow-hidden rounded-xl border-2 border-blue-500 bg-edge/30" data-browser-card>
            {shot
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={shot} alt={host(session?.url ?? null)} className="h-full w-full object-cover object-top" />
              : connecting ? <Loader2 className="mx-auto h-5 w-5 text-ink-muted motion-safe:animate-spin" aria-label={ui.connecting} /> : null}
          </button>
          <button type="button" onClick={() => setScreen("history")} aria-label={ui.history} className="absolute bottom-2 left-2 inline-flex h-10 w-10 items-center justify-center rounded-full border border-edge bg-panel text-ink shadow">
            <History className="h-5 w-5" />
          </button>
        </div>
        {canAct && (shot || yours) && (
          <div className="mt-3 flex justify-center">
            <button type="button" disabled={sending} onClick={() => void takeControl()} className={yours ? blue : plain}>{yours ? ui.yours : ui.takeover}</button>
          </div>
        )}
      </div>

      {question && <div className="mt-2">{question}</div>}
      {error && screen === "closed" && <p className="mt-1 text-xs text-rose-400" role="alert">{error}</p>}

      {session && !answered && session.answer && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-ink" data-browser-answer="true">{session.answer}</p>}
      {overlay}
    </div>
  );
}
