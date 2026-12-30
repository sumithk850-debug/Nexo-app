"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bookmark,
  Check,
  CornerDownLeft,
  Delete,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Globe,
  Hand,
  Loader2,
  Lock,
  Maximize2,
  Monitor,
  MousePointerClick,
  Pause,
  Play,
  Send,
  Smartphone,
  Square,
  Trash2,
  X,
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
const DEFAULT_SCREEN = { w: 412, h: 800 };
const DESKTOP_SCREEN = { w: 1280, h: 800 };

const TEXT = {
  en: {
    view: "Live browser", live: "LIVE", ws: "LIVE HD", poll: "SYNC", last: "Last picture",
    starting: "Starting a private browser…", opening: "Opening the website…", first: "Capturing the first frame…",
    stageQueue: "Queued", stageBoot: "Launching Chrome", stageOpen: "Opening page", stageLive: "Streaming",
    plan: "Here is my plan", start: "Start", cancel: "Cancel", ask: "Allow this step?", approve: "Approve", deny: "Don't allow",
    handoff: "This step needs you", handoffNote: "Take over, do it yourself on the picture, then give control back. Nothing you type is put in the chat or shown to the AI as text.",
    takeover: "Take over", giveback: "Give control back", pause: "Pause", resume: "Resume", stop: "Stop",
    paused: "Paused. The browser is waiting for you.", yours: "You are in control. Tap the picture to click.",
    typeHere: "Type into the page", goUrl: "Enter https:// URL and press Enter", send: "Send", back: "Back",
    showText: "Show text", hideText: "Hide text", mobile: "Mobile view", desktop: "Desktop view",
    pick: "Select from screen", picking: "Tap an item on the picture to add it to your message",
    close: "Close", step: "Picture after this step", now: "Back to live", timeline: "Steps",
    replay: "Replay", stopReplay: "Stop replay", exportMd: "Report", exportXlsx: "Excel",
    saveLogin: "Save login", loginSaved: "Login saved", clearLogin: "Clear login",
    jumpBack: "Back to viewer", tab: "Tab",
    failed: "That did not go through. Try again.",
  },
  si: {
    view: "Browser එක සජීවීව", live: "සජීවී", ws: "සජීවී WS", poll: "SYNC", last: "අන්තිම පින්තූරය",
    starting: "පෞද්ගලික browser එකක් පටන් ගන්නවා…", opening: "වෙබ් අඩවිය විවෘත කරනවා…", first: "පළමු පින්තූරය ගන්නවා…",
    stageQueue: "පෝලිමේ", stageBoot: "Chrome පටන්ගනිමින්", stageOpen: "පිටුව විවෘත කරමින්", stageLive: "සජීවී දසුන",
    plan: "මගේ සැලැස්ම මෙන්න", start: "පටන් ගන්න", cancel: "එපා", ask: "මේ පියවරට ඉඩ දෙනවද?", approve: "ඉඩ දෙනවා", deny: "ඉඩ නොදෙන්න",
    handoff: "මේ පියවර ඔයා කරන්න ඕන", handoffNote: "පාලනය අරගෙන පින්තූරය උඩම කරලා, ආයෙත් පාලනය දෙන්න. ඔයා type කරන දේ chat එකට යන්නේවත් AI එකට text විදිහට පෙන්නන්නේවත් නැහැ.",
    takeover: "පාලනය ගන්න", giveback: "පාලනය ආපහු දෙන්න", pause: "නවත්තන්න", resume: "දිගටම කරන්න", stop: "අවසන් කරන්න",
    paused: "තාවකාලිකව නවතා ඇත. Browser එක ඔයා එනකම් ඉන්නවා.", yours: "පාලනය ඔයා ළඟයි. Click කරන්න පින්තූරය tap කරන්න.",
    typeHere: "Page එකේ type කරන්න", goUrl: "https:// URL එක ලියා Enter ඔබන්න", send: "යවන්න", back: "ආපහු",
    showText: "අකුරු පෙන්වන්න", hideText: "අකුරු සඟවන්න", mobile: "Mobile දසුන", desktop: "Desktop දසුන",
    pick: "Screen එකෙන් තෝරන්න", picking: "ඔයාගේ message එකට දාන්න පින්තූරයේ දෙයක් tap කරන්න",
    close: "වසන්න", step: "මේ පියවරෙන් පස්සේ පින්තූරය", now: "සජීවී දසුනට", timeline: "පියවර",
    replay: "Replay", stopReplay: "Replay නවතන්න", exportMd: "Report", exportXlsx: "Excel",
    saveLogin: "Login save කරන්න", loginSaved: "Login save වුණා", clearLogin: "Login මකන්න",
    jumpBack: "Viewer එකට", tab: "Tab",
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

/** The browser run inside the reply's timeline: Realtime WS + SSE stream, WebP double-buffering, PiP, tabs, replay & exports. */
export function BrowserLiveView({ jobId, lang, answered, onStatusChange }: { jobId: string; lang: "en" | "si"; answered: boolean; onStatusChange?: (jobId: string, status: string) => void }) {
  const ui = TEXT[lang];
  const [session, setSession] = useState<Session | null>(null);
  const [picture, setPicture] = useState<string | null>(null);
  const [past, setPast] = useState<{ index: number; src: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const [urlDraft, setUrlDraft] = useState("");
  const [editingUrl, setEditingUrl] = useState(false);
  const [maskInput, setMaskInput] = useState(true);
  const [viewport, setViewport] = useState<ViewportMode>("mobile");
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>(DEFAULT_SCREEN);
  const [streamMode, setStreamMode] = useState<"ws" | "sse" | "poll">("sse");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [tapRipple, setTapRipple] = useState<{ x: number; y: number; at: number } | null>(null);
  const [inView, setInView] = useState(true);
  const [pipClosed, setPipClosed] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [savedOrigins, setSavedOrigins] = useState<{ available: boolean; origins: string[] }>({ available: false, origins: [] });
  const [loginSavedFlash, setLoginSavedFlash] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  const cardRef = useRef<HTMLElement | null>(null);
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

  // Watch visibility of the browser card so a floating PiP mini-player shows when scrolled away.
  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => setInView(entries[0]?.isIntersecting ?? true),
      { threshold: 0.12 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (session?.pendingKind === "handoff") setMaskInput(true);
  }, [session?.pendingKind]);

  useEffect(() => {
    if (!editingUrl) setUrlDraft(session?.url ?? "");
  }, [session?.url, editingUrl]);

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
        setStreamMode("ws");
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
      if (Date.now() - wsLastAt.current >= 3000) setStreamMode("poll");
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
        if (Date.now() - wsLastAt.current >= 3000) setStreamMode("sse");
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
    setFrameSize(next === "desktop" ? DESKTOP_SCREEN : DEFAULT_SCREEN);
    const ok = await act("input", { type: "viewport", mode: next });
    if (!ok) {
      setViewport(viewport);
      setFrameSize(viewport === "desktop" ? DESKTOP_SCREEN : DEFAULT_SCREEN);
    }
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
    const area = event.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - area.left) / area.width));
    const y = Math.min(1, Math.max(0, (event.clientY - area.top) / area.height));
    if (session?.control === "user" && !past) {
      // Optimistic tap ripple immediately on touch (zero waiting for round-trip).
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
    } else setOpen(true);
  }

  function submitUrl() {
    const trimmed = urlDraft.trim();
    if (!trimmed) return;
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    void act("input", { type: "goto", url: normalized }).then((ok) => {
      if (ok) setEditingUrl(false);
    });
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
  const activeOrigin = originOf(session?.url ?? null);
  const hasSavedLogin = Boolean(activeOrigin && savedOrigins.origins.includes(activeOrigin));
  const stage = !session || session.status === "starting" ? ui.starting : !session.url ? ui.opening : ui.first;
  const stageIndex = picture ? 3 : session?.url ? 2 : session && session.status !== "starting" ? 1 : 0;
  const shownPicture = past?.src ?? picture;
  const latestStep = session?.steps[session.steps.length - 1] ?? null;
  const isDesktopAspect = frameSize.w > frameSize.h;
  const frameStyle = isDesktopAspect
    ? { width: "100%", aspectRatio: `${frameSize.w} / ${frameSize.h}` }
    : { width: `min(100%, calc(62vh * ${frameSize.w} / ${frameSize.h}))`, aspectRatio: `${frameSize.w} / ${frameSize.h}` };

  const secondary = "inline-flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1 py-1.5 rounded-xl border border-edge bg-panel px-2.5 text-xs font-semibold text-ink disabled:opacity-50";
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
              <span className="min-w-0 flex-1 break-words text-ink">{step.label}</span>
              {step.shot && (
                <button type="button" onClick={() => void showStep(index, step.shot!)} aria-label={ui.step} className={`mt-0.5 shrink-0 text-xs ${past?.index === index ? "text-cyan" : "text-ink-muted hover:text-ink"}`}>
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <figure ref={cardRef} className={`mt-3 overflow-hidden rounded-2xl border border-edge bg-panel/60 ${live ? "kvx-live" : ""}`}>
        {/* Multi-tab bar when 2+ tabs exist */}
        {tabs.length > 1 && (
          <div className="flex items-center gap-1 overflow-x-auto border-b border-edge/60 bg-void/50 px-2 py-1">
            {tabs.map((tab) => (
              <button
                key={tab.i}
                type="button"
                onClick={() => void act("input", { type: "tab", index: tab.i })}
                className={`max-w-[9rem] shrink-0 truncate rounded-md border px-2 py-0.5 text-[10px] font-medium ${tab.active ? "border-cyan/60 bg-cyan/15 text-cyan" : "border-edge/50 bg-panel/60 text-ink-muted hover:text-ink"}`}
                title={tab.url}
              >
                {host(tab.url) || `${ui.tab} ${tab.i + 1}`}
              </button>
            ))}
          </div>
        )}

        <figcaption className="flex items-center gap-2 border-b border-edge/70 px-3 py-2 text-[11px] text-ink-muted">
          <span className="flex shrink-0 gap-1" aria-hidden="true">
            <i className="h-2 w-2 rounded-full bg-rose-400/70" />
            <i className="h-2 w-2 rounded-full bg-amber-300/70" />
            <i className="h-2 w-2 rounded-full bg-emerald-400/70" />
          </span>
          {yours && editingUrl ? (
            <form className="flex min-w-0 flex-1 items-center gap-1" onSubmit={(e) => { e.preventDefault(); submitUrl(); }}>
              <input
                type="url"
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                onBlur={() => setEditingUrl(false)}
                autoFocus
                placeholder={ui.goUrl}
                className="min-w-0 flex-1 rounded-full border border-cyan/50 bg-void px-2.5 py-0.5 text-[11px] text-ink outline-none"
              />
            </form>
          ) : (
            <button
              type="button"
              disabled={!yours}
              onClick={() => { if (yours) { setUrlDraft(session?.url ?? "https://"); setEditingUrl(true); } }}
              className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-full bg-void/60 px-2.5 py-1 text-left ${yours ? "cursor-text hover:ring-1 hover:ring-cyan/40" : "cursor-default"}`}
              title={yours ? ui.goUrl : session?.url ?? ui.view}
            >
              {session?.url ? <><Lock className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="truncate">{host(session.url)}</span></> : <><Globe className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="truncate">{ui.view}</span></>}
            </button>
          )}
          {live && session && (
            <button
              type="button"
              onClick={() => void toggleViewport()}
              aria-label={viewport === "mobile" ? ui.desktop : ui.mobile}
              title={viewport === "mobile" ? ui.desktop : ui.mobile}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-edge/60 bg-void/50 text-ink-muted hover:text-ink"
            >
              {viewport === "mobile" ? <Monitor className="h-3 w-3" /> : <Smartphone className="h-3 w-3" />}
            </button>
          )}
          {live && <span className="hidden shrink-0 font-mono text-[10px] text-ink-muted sm:inline">{formatElapsed(elapsedMs)}</span>}
          {past ? <button type="button" onClick={closePast} className="shrink-0 font-semibold text-cyan">{ui.now}</button>
            : live ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                <i className="h-1.5 w-1.5 rounded-full bg-rose-400 motion-safe:animate-pulse" />
                {streamMode === "ws" ? ui.ws : streamMode === "sse" ? ui.live : ui.poll}
              </span>
            ) : <span className="shrink-0">{ui.last}</span>}
          {shownPicture && <button type="button" onClick={() => setOpen(true)} aria-label={ui.view} className="shrink-0"><Maximize2 className="h-3.5 w-3.5" /></button>}
        </figcaption>

        <div className="relative mx-auto bg-void/40 transition-all duration-200" style={frameStyle}>
          {shownPicture ? (
            <div className={`absolute inset-0 ${yours || picking ? "cursor-crosshair" : "cursor-pointer"}`} onClick={tapScreen} data-browser-screen>
              {/* No key on img: prevents blank flash/remount flicker between live frames */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={shownPicture}
                alt={host(session?.url ?? null)}
                onLoad={(event) => {
                  if (past) return;
                  const img = event.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setFrameSize({ w: img.naturalWidth, h: img.naturalHeight });
                  }
                }}
                className="kvx-frame-smooth h-full w-full object-contain object-top"
              />
              {/* Optimistic user tap ripple */}
              {!past && tapRipple && (
                <span key={tapRipple.at} style={{ left: `${tapRipple.x * 100}%`, top: `${tapRipple.y * 100}%` }} className="pointer-events-none absolute">
                  <span className="kvx-ripple" />
                </span>
              )}
              {!past && live && session?.cursor && (
                <span key={session.cursor.at} style={{ left: `${session.cursor.x * 100}%`, top: `${session.cursor.y * 100}%` }} className="pointer-events-none absolute transition-all duration-300">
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
                <span className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-4" role="status">
                  <span className="kvx-live flex h-14 w-14 items-center justify-center rounded-full bg-void/90"><Globe className="h-6 w-6 text-cyan motion-safe:animate-pulse" aria-hidden="true" /></span>
                  <span className="rounded-full bg-void/90 px-3 py-1.5 text-xs font-semibold text-ink">{stage}</span>
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {[ui.stageQueue, ui.stageBoot, ui.stageOpen, ui.stageLive].map((label, idx) => (
                      <span key={label} className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${idx < stageIndex ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-300" : idx === stageIndex ? "border-cyan/60 bg-cyan/15 text-cyan" : "border-edge/60 bg-void/70 text-ink-muted"}`}>
                        {label}
                      </span>
                    ))}
                  </div>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Live narration strip */}
        {live && latestStep && session && session.pendingKind !== "plan" && (
          <div className="flex items-center gap-2 border-t border-edge/60 bg-void/40 px-3 py-1.5 text-[11px] text-ink-muted">
            <Loader2 className="h-3 w-3 shrink-0 text-cyan motion-safe:animate-spin" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{latestStep.label}</span>
            <span className="shrink-0 font-mono text-[10px] sm:hidden">{formatElapsed(elapsedMs)}</span>
          </div>
        )}

        {/* Horizontal step thumbnail timeline strip */}
        {shotSteps.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto border-t border-edge/60 bg-void/30 px-2.5 py-2" aria-label={ui.timeline}>
            {shotSteps.map(({ step, index }) => (
              <StepThumb
                key={`${index}-${step.shot}`}
                jobId={jobId}
                shot={step.shot!}
                label={step.label}
                active={past?.index === index}
                onClick={() => void showStep(index, step.shot!)}
              />
            ))}
          </div>
        )}

        {/* Replay & Export toolbar */}
        {session && (shotSteps.length > 0 || !live) && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-edge/60 bg-void/25 px-2.5 py-1.5">
            {shotSteps.length > 1 && (
              <button
                type="button"
                onClick={() => (replaying ? closePast() : setReplaying(true))}
                className="inline-flex items-center gap-1 rounded-lg border border-edge/70 bg-panel px-2 py-1 text-[11px] font-medium text-ink hover:border-cyan/60"
              >
                {replaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                {replaying ? ui.stopReplay : ui.replay}
              </button>
            )}
            <button
              type="button"
              onClick={exportMarkdown}
              className="inline-flex items-center gap-1 rounded-lg border border-edge/70 bg-panel px-2 py-1 text-[11px] font-medium text-ink hover:border-cyan/60"
            >
              <Download className="h-3 w-3" />
              {ui.exportMd}
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void exportExcel()}
              className="inline-flex items-center gap-1 rounded-lg border border-edge/70 bg-panel px-2 py-1 text-[11px] font-medium text-ink hover:border-cyan/60 disabled:opacity-50"
            >
              <FileSpreadsheet className="h-3 w-3" />
              {ui.exportXlsx}
            </button>
          </div>
        )}

        {live && session && session.pendingKind !== "plan" && (
          <div className="space-y-2 border-t border-edge/70 p-2">
            {yours ? (
              <>
                <div className="flex items-center justify-between gap-2 px-1">
                  <p className="text-xs text-amber-300">{ui.yours}</p>
                  {savedOrigins.available && activeOrigin && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void act("input", { type: "save_login" })}
                        className="inline-flex items-center gap-1 rounded-md border border-edge bg-panel px-2 py-0.5 text-[10px] font-medium text-ink hover:border-cyan/60"
                      >
                        <Bookmark className="h-2.5 w-2.5" />
                        {loginSavedFlash ? ui.loginSaved : ui.saveLogin}
                      </button>
                      {hasSavedLogin && (
                        <button
                          type="button"
                          onClick={() => void clearSavedLogin(activeOrigin)}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-300"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                          {ui.clearLogin}
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (draft) void act("input", { type: "text", text: draft }).then((ok) => ok && setDraft("")); }}>
                  <div className="relative flex min-w-0 flex-1 items-center">
                    <input
                      type={maskInput ? "password" : "text"}
                      autoComplete="off"
                      value={draft}
                      maxLength={500}
                      onChange={(event) => setDraft(event.target.value)}
                      placeholder={ui.typeHere}
                      aria-label={ui.typeHere}
                      className="min-h-10 min-w-0 flex-1 rounded-xl border border-edge bg-void pl-3 pr-9 text-sm text-ink"
                    />
                    <button
                      type="button"
                      onClick={() => setMaskInput((v) => !v)}
                      aria-label={maskInput ? ui.showText : ui.hideText}
                      className="absolute right-2 inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:text-ink"
                    >
                      {maskInput ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                  </div>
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

      {/* Floating Mini-Player (PiP) when scrolled away during a live run */}
      {live && !inView && picture && !pipClosed && (
        <div className="fixed bottom-24 right-3 z-40 w-40 overflow-hidden rounded-xl border border-cyan/50 bg-void/95 shadow-2xl sm:bottom-6 sm:right-6 sm:w-52">
          <div className="flex items-center justify-between gap-1 border-b border-edge/70 px-2 py-1 text-[10px] text-ink">
            <span className="inline-flex min-w-0 items-center gap-1 truncate">
              <i className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-400 motion-safe:animate-pulse" />
              <span className="truncate">{host(session?.url ?? null) || ui.live}</span>
            </span>
            <button type="button" aria-label={ui.close} onClick={() => setPipClosed(true)} className="shrink-0 text-ink-muted hover:text-ink">
              <X className="h-3 w-3" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => cardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })}
            aria-label={ui.jumpBack}
            className="block w-full bg-black/40"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={picture} alt={ui.view} className="h-28 w-full object-cover object-top" />
          </button>
        </div>
      )}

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
