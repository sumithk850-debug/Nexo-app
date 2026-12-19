"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Ban, CheckCircle2, Clock3, Loader2, Play, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";
import { CommandExecutionPanel } from "./CommandExecutionPanel";
import { RepoPlaybooksPanel } from "./RepoPlaybooksPanel";
import { SelfHealPanel } from "./SelfHealPanel";
import { AgentWatchersPanel } from "./AgentWatchersPanel";
import { AuthModal } from "./AuthModal";

type MissionStep = { title: string; instruction: string };
type StepResult = { title: string; output: string; completedAt: string; toolRuns?: Array<{ name: string; failed: boolean }> };
type Mission = {
  id: string;
  title: string;
  prompt: string;
  status: "queued" | "running" | "retry_wait" | "waiting_for_quota" | "awaiting_decision" | "completed" | "failed" | "cancelled";
  pending_decision?: { question: string; options: Array<{ id: string; label: string; summary?: string }>; stepTitle?: string } | null;
  plan: MissionStep[];
  current_step: number;
  step_results: StepResult[];
  result: string | null;
  verification: { status?: string; evidenceLevel?: string; checks?: Array<{ name: string; passed: boolean }>; note?: string } | null;
  attempt_count: number;
  max_attempts: number;
  last_error: string | null;
  cancel_requested: boolean;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};

const ACTIVE = new Set(["queued", "running", "retry_wait", "waiting_for_quota", "awaiting_decision"]);

function statusLabel(status: Mission["status"]) {
  switch (status) {
    case "queued": return "Queued";
    case "running": return "Working";
    case "retry_wait": return "Recovering";
    case "waiting_for_quota": return "Waiting for free AI quota";
    case "awaiting_decision": return "Awaiting your choice";
    case "completed": return "Completed";
    case "failed": return "Needs attention";
    case "cancelled": return "Cancelled";
  }
}

function formatDate(value: string) {
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  } catch {
    return value;
  }
}

type TimelineEvent = { id: number; step_index: number | null; kind: string; detail: Record<string, unknown> | null; created_at: string };

const EVENT_LABELS: Record<string, string> = {
  planned: "Plan saved", step_started: "Step started", tool_run: "Read-only tools used", step_saved: "Step saved",
  steering_applied: "Your instruction was applied", decision_requested: "Checkpoint decision requested", quota_paused: "Paused: free AI quota used up", quota_resumed: "Resumed",
  verified: "Verified", completed: "Mission completed", failed: "Failed", cancelled: "Cancelled",
};

/** Durable timeline: loaded from the database on demand, so it survives closing the browser or a worker restart. */
function MissionTimeline({ missionId, refreshKey }: { missionId: string; refreshKey: string }) {
  const [events, setEvents] = useState<TimelineEvent[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void authenticatedFetch(`/api/missions/${missionId}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((payload) => { if (!cancelled) setEvents(Array.isArray(payload.events) ? payload.events : []); })
      .catch(() => { if (!cancelled) setEvents([]); });
    return () => { cancelled = true; };
  }, [open, missionId, refreshKey]);
  return (
    <details className="mt-3 rounded-xl border border-edge bg-canvas/50" onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer px-4 py-2.5 text-xs font-semibold text-ink-muted">Timeline</summary>
      <ol className="space-y-1.5 border-t border-edge px-4 py-3 text-xs text-ink-muted">
        {events === null && <li>Loading…</li>}
        {events?.length === 0 && <li>No events recorded yet.</li>}
        {events?.map((event) => (
          <li key={event.id} className="flex gap-2">
            <span className="shrink-0 tabular-nums">{formatDate(event.created_at)}</span>
            <span>{EVENT_LABELS[event.kind] ?? event.kind}{event.step_index !== null ? ` (step ${event.step_index + 1})` : ""}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}

export function MissionCenter() {
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [missions, setMissions] = useState<Mission[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [steerDrafts, setSteerDrafts] = useState<Record<string, string>>({});
  const [requiresSignIn, setRequiresSignIn] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [osTab, setOsTab] = useState<"self-heal" | "playbooks" | "watchers">("self-heal");
  const [decisionDrafts, setDecisionDrafts] = useState<Record<string, string>>({});

  const hasActiveMissions = useMemo(() => missions.some((mission) => ACTIVE.has(mission.status)), [missions]);
  const handleAuthRequired = useCallback(() => {
    setRequiresSignIn(true);
    setError("");
  }, []);

  const loadMissions = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const response = await authenticatedFetch("/api/missions", { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) {
          setRequiresSignIn(true);
          setError("");
          return;
        }
        if (!quiet) setError(payload.error || "Could not load mission history.");
        return;
      }
      setMissions(Array.isArray(payload.missions) ? payload.missions as Mission[] : []);
      setRequiresSignIn(false);
      setError("");
    } catch {
      if (!quiet) setError("Connection problem. Your saved missions are still safe; try refreshing.");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMissions();
  }, [loadMissions]);

  useEffect(() => {
    if (!hasActiveMissions) return;
    const timer = window.setInterval(() => { void loadMissions(true); }, 12000);
    return () => window.clearInterval(timer);
  }, [hasActiveMissions, loadMissions]);

  async function submitMission(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requiresSignIn) {
      setSignInOpen(true);
      return;
    }
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || submitting) return;
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const response = await authenticatedFetch("/api/missions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ title: title.trim(), prompt: cleanPrompt }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) {
          setRequiresSignIn(true);
          setSignInOpen(true);
          setError("");
          return;
        }
        setError(payload.error || "Could not queue this mission.");
        return;
      }
      setMissions((current) => {
        const created = payload.mission as Mission;
        return [created, ...current.filter((mission) => mission.id !== created.id)].slice(0, 30);
      });
      setTitle("");
      setPrompt("");
      setNotice("Mission saved to the durable queue. It will keep progressing even if you close this page.");
    } catch {
      setError("Could not reach the mission service. Please retry; the request is protected against duplicate submissions.");
    } finally {
      setSubmitting(false);
    }
  }

  async function steerMission(mission: Mission) {
    const message = (steerDrafts[mission.id] ?? "").trim();
    if (busyId || !message) return;
    setBusyId(mission.id);
    setError("");
    setNotice("");
    try {
      const response = await authenticatedFetch(`/api/missions/${mission.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "steer", message }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.error || "Could not save this instruction.");
        return;
      }
      setSteerDrafts((drafts) => ({ ...drafts, [mission.id]: "" }));
      setNotice("Instruction saved. The agent applies it at the start of its next step.");
    } catch {
      setError("Could not reach the mission service to send this instruction.");
    } finally {
      setBusyId(null);
    }
  }

  async function resolveDecision(mission: Mission, optionLabel: string) {
    const clean = optionLabel.trim();
    if (busyId || !clean) return;
    setBusyId(mission.id);
    setError("");
    setNotice("");
    try {
      const response = await authenticatedFetch(`/api/missions/${mission.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "decide", optionLabel: clean }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.error || "Could not submit your decision.");
        return;
      }
      setDecisionDrafts((prev) => ({ ...prev, [mission.id]: "" }));
      setNotice("Decision recorded. The mission has resumed.");
      await loadMissions(true);
    } catch {
      setError("Could not reach the mission service.");
    } finally {
      setBusyId(null);
    }
  }

  async function resumeQuotaMission(mission: Mission) {
    if (busyId) return;
    setBusyId(mission.id);
    setError("");
    setNotice("");
    try {
      const response = await authenticatedFetch(`/api/missions/${mission.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "resume_quota" }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.error || "Could not continue this mission right now.");
        return;
      }
      setNotice("Mission queued to continue from its saved checkpoint.");
      await loadMissions(true);
    } catch {
      setError("Could not reach the mission service.");
    } finally {
      setBusyId(null);
    }
  }

  async function cancelMission(mission: Mission) {
    if (busyId) return;
    setBusyId(mission.id);
    setError("");
    setNotice("");
    try {
      const response = await authenticatedFetch(`/api/missions/${mission.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.error || "Could not cancel this mission.");
        return;
      }
      setNotice(payload.cancelRequested ? "Cancellation requested. The worker will stop at its next safe checkpoint." : "Mission cancelled.");
      await loadMissions(true);
    } catch {
      setError("Could not reach the mission service to cancel this task.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="min-h-screen bg-canvas text-ink">
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
        {!requiresSignIn ? (
          <CommandExecutionPanel onAuthRequired={handleAuthRequired} />
        ) : (
          <section className="mb-6 flex flex-col gap-4 rounded-2xl border border-cyan/25 bg-panel p-4 shadow-[0_12px_50px_rgba(0,0,0,0.12)] sm:flex-row sm:items-center sm:justify-between sm:p-5" role="status">
            <div>
              <h2 className="text-sm font-semibold text-ink">Sign in to start a mission</h2>
              <p className="mt-1 text-sm leading-5 text-ink-muted">Your saved tasks and command history are tied to your account.</p>
            </div>
            <button type="button" onClick={() => setSignInOpen(true)} className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-cyan px-4 py-2 text-sm font-semibold text-panel transition hover:brightness-110 sm:w-auto">
              Sign in or create account
            </button>
          </section>
        )}
        <Link href="/" className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm text-ink-muted transition hover:bg-panel hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Back to chat
        </Link>

        <section className="mt-5 overflow-hidden rounded-3xl border border-edge bg-panel shadow-[0_20px_80px_rgba(0,0,0,0.12)]">
          <div className="border-b border-edge bg-gradient-to-br from-cyan/10 via-panel to-panel px-5 py-6 sm:px-8 sm:py-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-2xl">
                <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-cyan/30 bg-cyan/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-cyan">
                  <Play className="h-3.5 w-3.5" /> Mission Agent
                </div>
                <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">Work that survives a closed tab.</h1>
                <p className="mt-3 max-w-xl text-sm leading-6 text-ink-muted sm:text-base">
                  Give KYVORIX a substantial task. It saves a plan, works one bounded step at a time, checkpoints each result, retries temporary failures, and keeps the finished deliverable here.
                </p>
              </div>
              <div className="flex items-center gap-2 rounded-2xl border border-edge bg-panel px-3 py-2 text-xs text-ink-muted">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                Durable queue
              </div>
            </div>
            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              {[
                { title: "Saved checkpoints", detail: "Progress survives refreshes and disconnects." },
                { title: "Bounded execution", detail: "Each worker call stays below the request ceiling." },
                { title: "Evidence-aware finish", detail: "Completion checks are saved with the result." },
              ].map((item) => (
                <div key={item.title} className="rounded-xl border border-edge bg-panel/80 p-3">
                  <div className="text-sm font-semibold">{item.title}</div>
                  <div className="mt-1 text-xs leading-5 text-ink-muted">{item.detail}</div>
                </div>
              ))}
            </div>
          </div>

          <form onSubmit={submitMission} className="space-y-4 p-5 sm:p-8">
            <div>
              <label htmlFor="mission-title" className="mb-1.5 block text-sm font-medium">Mission title <span className="font-normal text-ink-muted">(optional)</span></label>
              <input
                id="mission-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={120}
                placeholder="e.g. Prepare a complete launch plan"
                className="w-full rounded-xl border border-edge bg-canvas px-4 py-3 text-sm outline-none transition placeholder:text-ink-muted/70 focus:border-cyan"
              />
            </div>
            <div>
              <label htmlFor="mission-prompt" className="mb-1.5 block text-sm font-medium">What should KYVORIX work on?</label>
              <textarea
                id="mission-prompt"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                maxLength={12000}
                required
                rows={5}
                placeholder="Describe the goal, constraints, expected output, and what a successful result should include…"
                className="w-full resize-y rounded-xl border border-edge bg-canvas px-4 py-3 text-sm leading-6 outline-none transition placeholder:text-ink-muted/70 focus:border-cyan"
              />
              <div className="mt-1 text-right text-xs text-ink-muted">{prompt.length.toLocaleString()} / 12,000</div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-xl text-xs leading-5 text-ink-muted">Each step can use read-only tools (your connected GitHub repositories, web search and page reading). It cannot run commands or tests, change files, or deploy.</p>
              <button
                type="submit"
                disabled={!prompt.trim() || submitting}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-cyan px-5 py-3 text-sm font-semibold text-panel transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                {submitting ? "Saving mission…" : requiresSignIn ? "Sign in to start mission" : "Start durable mission"}
              </button>
            </div>
            {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</p>}
            {notice && <p role="status" className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">{notice}</p>}
          </form>
        </section>

        <section className="mt-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold">Mission history</h2>
              <p className="mt-1 text-sm text-ink-muted">The database is the source of truth, not this browser tab.</p>
            </div>
            {!requiresSignIn && (
              <button onClick={() => void loadMissions()} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-edge bg-panel px-3 py-2 text-sm text-ink-muted transition hover:text-ink" disabled={loading}>
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
              </button>
            )}
          </div>

          {requiresSignIn ? (
            <div className="rounded-2xl border border-dashed border-edge bg-panel/60 p-6 text-center text-sm text-ink-muted">Mission history will appear here after you sign in.</div>
          ) : loading && missions.length === 0 ? (
            <div className="flex items-center gap-3 rounded-2xl border border-edge bg-panel p-6 text-sm text-ink-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading saved missions…</div>
          ) : missions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-edge bg-panel/60 p-8 text-center">
              <Clock3 className="mx-auto h-8 w-8 text-ink-muted" />
              <p className="mt-3 font-medium">No missions yet</p>
              <p className="mt-1 text-sm text-ink-muted">Your first durable task will appear here.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {missions.map((mission) => {
                const doneSteps = Math.min(mission.current_step || 0, mission.plan?.length || 0);
                const progress = mission.plan?.length ? Math.round((doneSteps / mission.plan.length) * 100) : 0;
                const active = ACTIVE.has(mission.status);
                return (
                  <article key={mission.id} className="overflow-hidden rounded-2xl border border-edge bg-panel">
                    <div className="p-5 sm:p-6">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="break-words text-base font-semibold">{mission.title}</h3>
                            <span className={`rounded-full border px-2.5 py-1 text-xs font-medium ${
                              mission.status === "completed" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" :
                              mission.status === "failed" ? "border-red-500/30 bg-red-500/10 text-red-300" :
                              mission.status === "cancelled" ? "border-edge bg-canvas text-ink-muted" :
                              "border-cyan/30 bg-cyan/10 text-cyan"
                            }`}>{statusLabel(mission.status)}</span>
                          </div>
                          <p className="mt-1 text-xs text-ink-muted">Created {formatDate(mission.created_at)}</p>
                        </div>
                        {active && (
                          <button onClick={() => void cancelMission(mission)} disabled={busyId === mission.id || mission.cancel_requested} className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-2 text-xs text-ink-muted transition hover:border-red-500/40 hover:text-red-300 disabled:opacity-50">
                            {busyId === mission.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                            {mission.cancel_requested ? "Stopping…" : "Cancel"}
                          </button>
                        )}
                      </div>

                      {mission.plan?.length > 0 && (
                        <div className="mt-4">
                          <div className="mb-2 flex items-center justify-between text-xs text-ink-muted">
                            <span>{doneSteps} of {mission.plan.length} steps saved</span>
                            <span>{progress}%</span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-canvas">
                            <div className="h-full rounded-full bg-cyan transition-all" style={{ width: `${progress}%` }} />
                          </div>
                          <ol className="mt-4 space-y-2">
                            {mission.plan.map((step, index) => (
                              <li key={`${mission.id}-${index}`} className="flex items-start gap-2.5 text-sm">
                                {index < doneSteps ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> : index === doneSteps && active ? <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-cyan" /> : <span className="mt-0.5 h-4 w-4 shrink-0 rounded-full border border-edge" />}
                                <span className={index < doneSteps ? "text-ink" : index === doneSteps && active ? "text-ink" : "text-ink-muted"}>
                                  {index === doneSteps && active ? (<><span className="font-semibold text-cyan">Sub-agent is running</span><span className="text-ink-muted">{` · ${step.title}`}</span></>) : step.title}
                                  {mission.step_results?.[index]?.toolRuns?.length ? <span className="ml-2 text-xs tabular-nums text-ink-muted">· {mission.step_results[index].toolRuns!.filter((run) => !run.failed).length}/{mission.step_results[index].toolRuns!.length} tool calls ok</span> : null}
                                </span>
                              </li>
                            ))}
                          </ol>
                        </div>
                      )}

                      <MissionTimeline missionId={mission.id} refreshKey={`${mission.updated_at}:${mission.status}`} />
                      {mission.status === "awaiting_decision" && mission.pending_decision && (
                        <div className="mt-4 rounded-2xl border border-cyan/35 bg-cyan/10 p-4">
                          <p className="text-xs font-bold uppercase tracking-wider text-cyan">Checkpoint Decision Required</p>
                          <p className="mt-1 text-sm font-medium text-ink">{mission.pending_decision.question}</p>
                          <div className="mt-3 grid gap-2 sm:grid-cols-2">
                            {mission.pending_decision.options.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={busyId === mission.id}
                                onClick={() => void resolveDecision(mission, opt.label)}
                                className="rounded-xl border border-cyan/30 bg-panel px-3 py-2.5 text-left transition hover:border-cyan hover:bg-cyan/15 disabled:opacity-50"
                              >
                                <span className="block text-xs font-semibold text-ink">{opt.label}</span>
                                {opt.summary && <span className="mt-0.5 block text-[11px] text-ink-muted">{opt.summary}</span>}
                              </button>
                            ))}
                          </div>
                          <form
                            className="mt-3 flex gap-2"
                            onSubmit={(ev) => {
                              ev.preventDefault();
                              void resolveDecision(mission, decisionDrafts[mission.id] ?? "");
                            }}
                          >
                            <input
                              value={decisionDrafts[mission.id] ?? ""}
                              onChange={(ev) => setDecisionDrafts((prev) => ({ ...prev, [mission.id]: ev.target.value.slice(0, 1500) }))}
                              placeholder="Or type a custom decision..."
                              className="min-w-0 flex-1 rounded-lg border border-edge bg-canvas px-3 py-1.5 text-xs text-ink outline-none focus:border-cyan"
                            />
                            <button
                              type="submit"
                              disabled={busyId === mission.id || !(decisionDrafts[mission.id] ?? "").trim()}
                              className="rounded-lg bg-cyan px-3 py-1.5 text-xs font-semibold text-void disabled:opacity-50"
                            >
                              Resume
                            </button>
                          </form>
                        </div>
                      )}
                      {mission.status === "waiting_for_quota" && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 py-2.5 text-xs text-amber-200">
                          <p>AI quota limit reached. Your progress checkpoint is saved and it will continue when quota resets.</p>
                          <button
                            type="button"
                            disabled={busyId === mission.id}
                            onClick={() => void resumeQuotaMission(mission)}
                            className="shrink-0 rounded-lg bg-cyan px-3 py-1.5 text-xs font-semibold text-void transition hover:brightness-110 disabled:opacity-50"
                          >
                            Continue
                          </button>
                        </div>
                      )}
                      {active && (
                        <form className="mt-3 flex gap-2" onSubmit={(event) => { event.preventDefault(); void steerMission(mission); }}>
                          <input value={steerDrafts[mission.id] ?? ""} onChange={(event) => setSteerDrafts((drafts) => ({ ...drafts, [mission.id]: event.target.value.slice(0, 1500) }))} placeholder="Steer this mission (applied at the next step)" className="min-w-0 flex-1 rounded-lg border border-edge bg-canvas px-3 py-2 text-xs outline-none focus:border-cyan/50" />
                          <button type="submit" disabled={busyId === mission.id || !(steerDrafts[mission.id] ?? "").trim()} className="rounded-lg border border-edge px-3 py-2 text-xs text-ink-muted transition hover:border-cyan/40 hover:text-cyan disabled:opacity-50">Send</button>
                        </form>
                      )}
                      {mission.status === "retry_wait" && <p className="mt-3 text-xs text-amber-300">A temporary error occurred. The worker will retry automatically (attempt {mission.attempt_count} of {mission.max_attempts || 3}).</p>}
                      {mission.status === "failed" && mission.last_error && <p className="mt-3 rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-300">{mission.last_error}</p>}
                      {mission.status === "completed" && mission.verification && (
                        <div className="mt-4 rounded-xl border border-edge bg-canvas/60 p-4">
                          <div className="flex items-center gap-2 text-sm font-semibold">
                            <ShieldCheck className="h-4 w-4 text-emerald-400" />
                            {mission.verification.evidenceLevel === "tool-evidenced" ? "Output + read-only tool evidence" : "Output checks (no external evidence)"}: {mission.verification.status === "passed" ? "Passed" : "Review recommended"}
                          </div>
                          {mission.verification.checks?.map((check) => (
                            <div key={check.name} className="mt-2 flex items-start gap-2 text-xs text-ink-muted">
                              {check.passed ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 text-emerald-400" /> : <XCircle className="mt-0.5 h-3.5 w-3.5 text-amber-400" />}
                              {check.name}
                            </div>
                          ))}
                          {mission.verification.note && <p className="mt-3 text-xs leading-5 text-ink-muted">{mission.verification.note}</p>}
                        </div>
                      )}
                      {mission.result && (
                        <details className="mt-4 rounded-xl border border-edge bg-canvas/50">
                          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">Open completed deliverable</summary>
                          <div className="border-t border-edge px-4 py-4">
                            <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-6 text-ink">{mission.result}</pre>
                          </div>
                        </details>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
        {!requiresSignIn && (
          <section className="mt-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold tracking-tight text-ink">Agentic OS Workbench</h2>
                <p className="text-xs text-ink-muted">Self-healing verification loops, learned Repo Playbooks, and proactive background watchers.</p>
              </div>
              <div className="flex flex-wrap gap-1.5 rounded-xl border border-edge bg-panel p-1">
                {([
                  { id: "self-heal", label: "Self-Heal Loops" },
                  { id: "playbooks", label: "Repo Playbooks" },
                  { id: "watchers", label: "Proactive Watchers" },
                ] as const).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setOsTab(tab.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      osTab === tab.id ? "bg-cyan text-void" : "text-ink-muted hover:text-ink"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
            {osTab === "self-heal" && <SelfHealPanel onAuthRequired={handleAuthRequired} />}
            {osTab === "playbooks" && <RepoPlaybooksPanel onAuthRequired={handleAuthRequired} />}
            {osTab === "watchers" && <AgentWatchersPanel onAuthRequired={handleAuthRequired} />}
          </section>
        )}
      </div>
      {signInOpen && (
        <AuthModal
          open
          initialMode="login"
          onClose={() => setSignInOpen(false)}
          onSuccess={() => {
            setSignInOpen(false);
            setRequiresSignIn(false);
            void loadMissions();
          }}
        />
      )}
    </main>
  );
}
