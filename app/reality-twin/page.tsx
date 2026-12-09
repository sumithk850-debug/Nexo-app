"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Activity, ArrowLeft, CheckCircle2, CircleAlert, Cpu, GitBranch, Play, RotateCcw, ShieldCheck, Sparkles, Timer, XCircle } from "lucide-react";
import { runTwinSimulation, type TwinModel, type TwinScenario, type TwinSimulationResult } from "@/lib/realityTwin/engine";

const model: TwinModel = {
  id: "web-application",
  name: "Web Application Twin",
  initialState: { activeUsers: 0, queuedJobs: 0, errorCount: 0, serviceHealthy: true },
  invariants: [
    { id: "queue-safe", path: "queuedJobs", operator: "gte", value: 0, description: "Queue depth stays non-negative" },
    { id: "service-health", path: "serviceHealthy", operator: "truthy", description: "Service health flag remains true" },
  ],
};

const scenarios: TwinScenario[] = [
  {
    id: "normal-traffic",
    name: "Normal traffic",
    seed: 20261209,
    events: [
      { id: "users-1", at: 1, type: "set", path: "activeUsers", value: 25, note: "25 testers connect" },
      { id: "jobs-1", at: 2, type: "set", path: "queuedJobs", value: 4, note: "Four jobs enter the queue" },
      { id: "drain-1", at: 3, type: "set", path: "queuedJobs", value: 0, note: "Workers drain the queue" },
      { id: "health-1", at: 4, type: "assert", path: "serviceHealthy", operator: "truthy", note: "Verify service health" },
    ],
  },
  {
    id: "queue-pressure",
    name: "Queue pressure",
    seed: 20261210,
    events: [
      { id: "users-2", at: 1, type: "set", path: "activeUsers", value: 25, note: "All 25 testers are active" },
      { id: "jobs-2", at: 2, type: "set", path: "queuedJobs", value: 50, note: "Requests exceed available workers" },
      { id: "outage-1", at: 3, type: "failure", note: "Worker capacity interruption simulated", severity: "high" },
      { id: "queue-check", at: 4, type: "assert", path: "queuedJobs", operator: "lte", value: 10, note: "Check queue target (10)" },
    ],
  },
];

function statusIcon(status: TwinSimulationResult["status"]) {
  if (status === "passed") return <CheckCircle2 className="h-5 w-5 text-emerald-400" />;
  if (status === "attention") return <CircleAlert className="h-5 w-5 text-amber-400" />;
  return <XCircle className="h-5 w-5 text-rose-400" />;
}

export default function RealityTwinPage() {
  const [selectedId, setSelectedId] = useState(scenarios[0].id);
  const [result, setResult] = useState<TwinSimulationResult | null>(null);
  const selected = scenarios.find((scenario) => scenario.id === selectedId) || scenarios[0];
  const preview = useMemo(() => result, [result]);

  function run() {
    try {
      setResult(runTwinSimulation(model, selected));
    } catch {
      setResult(null);
    }
  }

  return (
    <main className="min-h-dvh bg-void text-ink">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-5 sm:px-6 sm:py-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-edge px-3 text-sm text-ink-muted transition hover:border-cyan/40 hover:text-ink">
            <ArrowLeft className="h-4 w-4" /> Back to KYVORIX
          </Link>
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3 py-1.5 text-xs font-semibold text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400" /> Local deterministic runtime · $0 API calls
          </span>
        </header>

        <section className="relative overflow-hidden rounded-3xl border border-cyan/25 bg-panel p-5 shadow-[0_18px_60px_rgba(0,0,0,0.18)] sm:p-8">
          <div className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full bg-cyan/10 blur-3xl" />
          <div className="relative">
            <p className="text-xs font-bold uppercase tracking-[0.24em] text-cyan">KYVORIX · Reality Twin Engine</p>
            <h1 className="mt-3 max-w-3xl text-3xl font-bold tracking-tight sm:text-4xl">Model the system. Test the possible.</h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-ink-muted sm:text-base">A deterministic software twin that replays workflows, checks invariants, and exposes simulated failure conditions before implementation. AI is not used to decide simulation outcomes.</p>
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: "Runtime", value: "Deterministic", icon: Cpu },
                { label: "Replay", value: "Seeded", icon: RotateCcw },
                { label: "Validation", value: "Invariants", icon: ShieldCheck },
                { label: "Clock", value: "Virtual", icon: Timer },
              ].map((item) => <div key={item.label} className="rounded-2xl border border-edge bg-void/35 p-3"><item.icon className="h-4 w-4 text-cyan" /><p className="mt-3 text-[10px] uppercase tracking-wider text-ink-faint">{item.label}</p><p className="mt-1 text-sm font-semibold text-ink">{item.value}</p></div>)}
            </div>
          </div>
        </section>

        <section className="grid gap-5 lg:grid-cols-[0.85fr_1.15fr]">
          <div className="rounded-2xl border border-edge bg-panel p-4 sm:p-5">
            <div className="flex items-center gap-2"><GitBranch className="h-4 w-4 text-cyan" /><h2 className="font-semibold">Scenario Lab</h2></div>
            <p className="mt-1 text-xs leading-5 text-ink-muted">Choose a reproducible scenario. The same seed and inputs always produce the same result.</p>
            <div className="mt-4 space-y-2">
              {scenarios.map((scenario) => <button key={scenario.id} type="button" onClick={() => { setSelectedId(scenario.id); setResult(null); }} className={`w-full rounded-xl border p-3 text-left transition ${selectedId === scenario.id ? "border-cyan/50 bg-cyan/10" : "border-edge bg-void/25 hover:border-cyan/25"}`}>
                <span className="block text-sm font-semibold">{scenario.name}</span>
                <span className="mt-1 block text-xs text-ink-muted">{scenario.events.length} events · Seed {scenario.seed}</span>
              </button>)}
            </div>
            <button type="button" onClick={run} className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-cyan px-4 text-sm font-bold text-slate-950 transition hover:brightness-110">
              <Play className="h-4 w-4" /> Run deterministic simulation
            </button>
            <p className="mt-3 text-[11px] leading-5 text-ink-faint">Runs in this browser tab. No external AI provider, paid API, database write, or deployment is called.</p>
          </div>

          <div className="rounded-2xl border border-edge bg-panel p-4 sm:p-5">
            <div className="flex items-center gap-2"><Activity className="h-4 w-4 text-cyan" /><h2 className="font-semibold">Live Event Timeline</h2></div>
            {!preview ? <div className="mt-5 flex min-h-48 flex-col items-center justify-center rounded-xl border border-dashed border-edge bg-void/20 px-4 text-center"><Sparkles className="h-7 w-7 text-cyan/70" /><p className="mt-3 text-sm font-semibold">Ready to simulate</p><p className="mt-1 text-xs text-ink-muted">Run a scenario to see every state transition and validation result.</p></div> : <div className="mt-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-edge bg-void/30 p-3">{statusIcon(preview.status)}<span className="mr-auto text-sm font-semibold capitalize">{preview.status}</span><span className="text-xs text-ink-muted">{preview.metrics.eventsApplied}/{preview.metrics.eventsTotal} applied</span></div>
              {preview.timeline.map((entry) => <div key={entry.eventId} className="rounded-xl border border-edge bg-void/25 p-3"><div className="flex items-center justify-between gap-2"><span className="font-mono text-[11px] text-cyan">T+{entry.at}</span><span className={`text-[10px] font-bold uppercase ${entry.status === "failed" || entry.status === "error" ? "text-amber-400" : "text-emerald-400"}`}>{entry.status}</span></div><p className="mt-1 text-xs leading-5 text-ink-muted">{entry.message}</p><pre className="mt-2 overflow-x-auto rounded-lg bg-black/20 p-2 text-[10px] text-ink-muted">{JSON.stringify(entry.stateSnapshot, null, 2)}</pre></div>)}
            </div>}
          </div>
        </section>

        {preview && <section className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-edge bg-panel p-4 sm:p-5"><h2 className="font-semibold">Simulation Metrics</h2><div className="mt-4 grid grid-cols-2 gap-3">{Object.entries(preview.metrics).map(([key, value]) => <div key={key} className="rounded-xl bg-void/35 p-3"><p className="text-[10px] uppercase tracking-wide text-ink-faint">{key.replace(/[A-Z]/g, (letter) => ` ${letter}`)}</p><p className="mt-1 text-xl font-bold tabular-nums">{value}</p></div>)}</div></div>
          <div className="rounded-2xl border border-edge bg-panel p-4 sm:p-5"><h2 className="font-semibold">Invariant Observatory</h2><div className="mt-4 space-y-2">{preview.invariants.map((item) => <div key={item.id} className="flex items-start gap-2 rounded-xl bg-void/35 p-3"><span className="mt-0.5">{item.passed ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <CircleAlert className="h-4 w-4 text-amber-400" />}</span><div><p className="text-xs font-semibold">{item.description}</p><p className="mt-1 text-[10px] text-ink-faint">Actual value: {String(item.actual)}</p></div></div>)}</div></div>
        </section>}
      </div>
    </main>
  );
}
