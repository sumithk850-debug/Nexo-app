"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Activity, ArrowLeft, CheckCircle2, CircleAlert, Cpu, Download, GitBranch, Play, RotateCcw, ShieldCheck, Sparkles, Timer, XCircle, Boxes, Workflow, Database, ShieldAlert, Gauge, FileText } from "lucide-react";
import { runTwinSimulation, type TwinSimulationResult } from "@/lib/realityTwin/engine";
import { analyzeRequirements, buildTwinModelFromRequirements, type RequirementInput } from "@/lib/realityTwin/requirements";
import { scenarioTemplates } from "@/lib/realityTwin/scenarios";
import { buildFailureScenario, failureCatalog } from "@/lib/realityTwin/failures";
import { projectScale, runSecurityObservatory } from "@/lib/realityTwin/observatories";
import { generateTwinBlueprint } from "@/lib/realityTwin/blueprint";
import { createDeveloperIntegrationPlan } from "@/lib/realityTwin/developerIntegration";

const initialInput: RequirementInput = {
  name: "My Web Application",
  purpose: "A web application that helps users complete a core workflow and manage their information.",
  actors: ["Visitor", "Member", "Administrator", "Background worker"],
  expectedUsers: 25,
  peakConcurrentUsers: 10,
  dataTypes: ["personal"],
  authentication: "required",
  externalIntegrations: ["GitHub", "Supabase"],
  backupEnabled: true,
  auditLogging: true,
  rateLimiting: true,
  deploymentEnvironment: "managed",
};

const dataOptions: RequirementInput["dataTypes"] = ["public", "personal", "financial", "health", "credentials"];

function statusIcon(status: TwinSimulationResult["status"]) {
  if (status === "passed") return <CheckCircle2 className="h-5 w-5 text-emerald-400" />;
  if (status === "attention") return <CircleAlert className="h-5 w-5 text-amber-400" />;
  return <XCircle className="h-5 w-5 text-rose-400" />;
}
function severityClass(severity: string) {
  if (severity === "critical" || severity === "high") return "text-rose-300 border-rose-400/25 bg-rose-400/5";
  if (severity === "medium" || severity === "warning") return "text-amber-300 border-amber-400/25 bg-amber-400/5";
  return "text-cyan border-cyan/20 bg-cyan/5";
}

export default function RealityTwinPage() {
  const [input, setInput] = useState<RequirementInput>(initialInput);
  const [selectedScenarioId, setSelectedScenarioId] = useState("normal-journey");
  const [result, setResult] = useState<TwinSimulationResult | null>(null);
  const analysis = useMemo(() => analyzeRequirements(input), [input]);
  const model = useMemo(() => buildTwinModelFromRequirements(input), [input]);
  const scenarios = useMemo(() => [...scenarioTemplates.map((template) => template.build(input)), ...failureCatalog.map((failure) => buildFailureScenario(failure))], [input]);
  const selectedScenario = scenarios.find((scenario) => scenario.id === selectedScenarioId) || scenarios[0];
  const security = useMemo(() => runSecurityObservatory(input), [input]);
  const scale = useMemo(() => projectScale(input), [input]);
  const blueprint = useMemo(() => generateTwinBlueprint(input, model, scenarios, analysis, security, scale, result || undefined), [input, model, scenarios, analysis, security, scale, result]);
  const developerPlan = useMemo(() => createDeveloperIntegrationPlan(blueprint), [blueprint]);
  const activeResult = result?.scenarioId === selectedScenario.id ? result : null;

  function update<K extends keyof RequirementInput>(key: K, value: RequirementInput[K]) {
    setInput((current) => ({ ...current, [key]: value }));
    setResult(null);
  }
  function toggleDataType(value: RequirementInput["dataTypes"][number]) {
    const next = input.dataTypes.includes(value) ? input.dataTypes.filter((item) => item !== value) : [...input.dataTypes, value];
    update("dataTypes", next);
  }
  function run() {
    try { setResult(runTwinSimulation(model, selectedScenario)); }
    catch { setResult(null); }
  }
  function downloadBlueprint() {
    const blob = new Blob([blueprint.markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = (input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "reality-twin") + "-blueprint.md";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main className="min-h-dvh bg-void text-ink">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-5 sm:px-6 sm:py-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-edge px-3 text-sm text-ink-muted transition hover:border-cyan/40 hover:text-ink">
            <ArrowLeft className="h-4 w-4" /> Back to KYVORIX
          </Link>
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3 py-1.5 text-xs font-semibold text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400" /> Local deterministic runtime · No AI API calls
          </span>
        </header>

        <section className="relative overflow-hidden rounded-3xl border border-cyan/25 bg-panel p-5 shadow-[0_18px_60px_rgba(0,0,0,0.18)] sm:p-8">
          <div className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full bg-cyan/10 blur-3xl" />
          <div className="relative">
            <p className="text-xs font-bold uppercase tracking-[0.24em] text-cyan">KYVORIX · Reality Twin Engine</p>
            <h1 className="mt-3 max-w-3xl text-3xl font-bold tracking-tight sm:text-4xl">Model the system. Test the possible.</h1>
            <p className="mt-3 max-w-3xl text-sm leading-6 text-ink-muted sm:text-base">Build a structured software twin, explore deterministic scenarios, inspect rule-based risks, and generate a draft implementation blueprint. Simulation outcomes are computed by code—not decided by an AI model.</p>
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

        <section className="grid gap-4 sm:grid-cols-3">
          {[
            { label: "Requirements completeness", value: analysis.completeness + "%", icon: FileText },
            { label: "Security rules triggered", value: String(security.filter((item) => item.severity === "critical" || item.severity === "high").length), icon: ShieldAlert },
            { label: "Estimated queue pressure", value: scale.queuePressure, icon: Gauge },
          ].map((item) => <div key={item.label} className="rounded-2xl border border-edge bg-panel p-4"><item.icon className="h-4 w-4 text-cyan" /><p className="mt-3 text-[10px] uppercase tracking-wide text-ink-faint">{item.label}</p><p className="mt-1 text-xl font-bold capitalize">{item.value}</p></div>)}
        </section>

        <section className="grid gap-5 lg:grid-cols-[0.9fr_1.1fr]">
          <div className="rounded-2xl border border-edge bg-panel p-4 sm:p-5">
            <div className="flex items-center gap-2"><Boxes className="h-4 w-4 text-cyan" /><h2 className="font-semibold">Requirements Intelligence</h2></div>
            <p className="mt-1 text-xs leading-5 text-ink-muted">Structured inputs are analyzed locally with transparent rules. No prompt is sent to an AI provider.</p>
            <div className="mt-4 space-y-3">
              <label className="block text-xs font-medium text-ink-muted">Project name<input value={input.name} onChange={(e) => update("name", e.target.value)} className="mt-1.5 min-h-10 w-full rounded-xl border border-edge bg-void/40 px-3 text-sm text-ink outline-none focus:border-cyan/50" /></label>
              <label className="block text-xs font-medium text-ink-muted">Project purpose<textarea value={input.purpose} onChange={(e) => update("purpose", e.target.value)} rows={3} className="mt-1.5 w-full rounded-xl border border-edge bg-void/40 px-3 py-2 text-sm text-ink outline-none focus:border-cyan/50" /></label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-ink-muted">Expected users<input type="number" min="0" max="100000000" value={input.expectedUsers} onChange={(e) => update("expectedUsers", Number(e.target.value))} className="mt-1.5 min-h-10 w-full rounded-xl border border-edge bg-void/40 px-3 text-sm text-ink outline-none focus:border-cyan/50" /></label>
                <label className="block text-xs font-medium text-ink-muted">Peak concurrent<input type="number" min="0" max="100000000" value={input.peakConcurrentUsers} onChange={(e) => update("peakConcurrentUsers", Number(e.target.value))} className="mt-1.5 min-h-10 w-full rounded-xl border border-edge bg-void/40 px-3 text-sm text-ink outline-none focus:border-cyan/50" /></label>
              </div>
              <label className="block text-xs font-medium text-ink-muted">Authentication
                <select value={input.authentication} onChange={(e) => update("authentication", e.target.value as RequirementInput["authentication"])} className="mt-1.5 min-h-10 w-full rounded-xl border border-edge bg-void/40 px-3 text-sm text-ink outline-none focus:border-cyan/50">
                  <option value="required">Required</option><option value="optional">Optional</option><option value="none">None</option>
                </select>
              </label>
              <div><p className="text-xs font-medium text-ink-muted">Data classification</p><div className="mt-2 grid grid-cols-2 gap-2">
                {dataOptions.map((item) => <label key={item} className="flex min-h-9 items-center gap-2 rounded-lg border border-edge bg-void/25 px-2 text-xs capitalize"><input type="checkbox" checked={input.dataTypes.includes(item)} onChange={() => toggleDataType(item)} className="accent-cyan" />{item}</label>)}
              </div></div>
              <label className="block text-xs font-medium text-ink-muted">Actors (comma-separated)<input value={input.actors.join(", ")} onChange={(e) => update("actors", e.target.value.split(","))} className="mt-1.5 min-h-10 w-full rounded-xl border border-edge bg-void/40 px-3 text-sm text-ink outline-none focus:border-cyan/50" /></label>
              <label className="block text-xs font-medium text-ink-muted">External integrations (comma-separated)<input value={input.externalIntegrations.join(", ")} onChange={(e) => update("externalIntegrations", e.target.value.split(","))} className="mt-1.5 min-h-10 w-full rounded-xl border border-edge bg-void/40 px-3 text-sm text-ink outline-none focus:border-cyan/50" /></label>
              <div className="grid grid-cols-2 gap-2">
                {([{key:"backupEnabled",label:"Backups planned"},{key:"auditLogging",label:"Audit logging"},{key:"rateLimiting",label:"Rate limiting"}] as const).map((item) => <label key={item.key} className="flex min-h-9 items-center gap-2 rounded-lg border border-edge bg-void/25 px-2 text-xs"><input type="checkbox" checked={input[item.key]} onChange={(e) => update(item.key, e.target.checked)} className="accent-cyan" />{item.label}</label>)}
              </div>
            </div>
            <div className="mt-4 rounded-xl border border-edge bg-void/25 p-3"><div className="flex items-center justify-between gap-2"><span className="text-xs font-semibold">Requirements findings</span><span className="text-xs tabular-nums text-cyan">{analysis.completeness}% complete</span></div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-edge"><div className="h-full rounded-full bg-cyan transition-all" style={{width: analysis.completeness + "%"}} /></div>
              {analysis.findings.length === 0 ? <p className="mt-3 text-xs text-emerald-300">No requirement rules triggered.</p> : <div className="mt-3 space-y-2">{analysis.findings.map((finding) => <div key={finding.id} className={"rounded-lg border p-2 " + severityClass(finding.severity)}><p className="text-xs font-semibold">{finding.title}</p><p className="mt-1 text-[11px] leading-5 opacity-85">{finding.recommendation}</p></div>)}</div>}
            </div>
          </div>

          <div className="space-y-5">
            <div className="rounded-2xl border border-edge bg-panel p-4 sm:p-5">
              <div className="flex items-center gap-2"><GitBranch className="h-4 w-4 text-cyan" /><h2 className="font-semibold">Scenario Lab</h2></div>
              <p className="mt-1 text-xs leading-5 text-ink-muted">Select a reproducible scenario. Each run uses a fixed seed and a virtual clock.</p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {scenarios.map((scenario) => <button key={scenario.id} type="button" onClick={() => {setSelectedScenarioId(scenario.id);setResult(null);}} className={"rounded-xl border p-3 text-left transition " + (selectedScenarioId===scenario.id?"border-cyan/50 bg-cyan/10":"border-edge bg-void/25 hover:border-cyan/25")}>
                  <span className="block text-sm font-semibold">{scenario.name}</span><span className="mt-1 block text-xs text-ink-muted">{scenario.events.length} events · Seed {scenario.seed}</span>
                </button>)}
              </div>
              <button type="button" onClick={run} className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-cyan px-4 text-sm font-bold text-slate-950 transition hover:brightness-110"><Play className="h-4 w-4" /> Run deterministic simulation</button>
              {!activeResult ? <p className="mt-3 text-[11px] text-ink-faint">Simulation runs in this browser tab. No external service, paid API, or database write is called.</p> : <div className="mt-4 space-y-2">
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-edge bg-void/30 p-3">{statusIcon(activeResult.status)}<span className="mr-auto text-sm font-semibold capitalize">{activeResult.status}</span><span className="text-xs text-ink-muted">{activeResult.metrics.eventsApplied}/{activeResult.metrics.eventsTotal} applied</span></div>
                {activeResult.timeline.map((entry) => <div key={entry.eventId} className="rounded-xl border border-edge bg-void/25 p-3"><div className="flex items-center justify-between gap-2"><span className="font-mono text-[11px] text-cyan">T+{entry.at}</span><span className="text-[10px] font-bold uppercase text-ink-muted">{entry.status}</span></div><p className="mt-1 text-xs leading-5 text-ink-muted">{entry.message}</p><pre className="mt-2 overflow-x-auto rounded-lg bg-black/20 p-2 text-[10px] text-ink-muted">{JSON.stringify(entry.stateSnapshot,null,2)}</pre></div>)}
              </div>}
            </div>

            <div className="rounded-2xl border border-edge bg-panel p-4 sm:p-5">
              <div className="flex items-center gap-2"><Activity className="h-4 w-4 text-cyan" /><h2 className="font-semibold">Twin Canvas</h2></div>
              <p className="mt-1 text-xs text-ink-muted">Logical components derived from the declared system boundaries.</p>
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {[{name:"Web Client",icon:Workflow},{name:"Identity Boundary",icon:ShieldCheck},{name:"Application API",icon:Cpu},{name:"Data Store",icon:Database},{name:"Job Queue",icon:Activity},{name:"External Services",icon:GitBranch}].map((item) => <div key={item.name} className="flex min-h-20 flex-col justify-between rounded-xl border border-cyan/20 bg-cyan/5 p-3"><item.icon className="h-4 w-4 text-cyan" /><span className="text-xs font-semibold">{item.name}</span></div>)}
              </div>
              <p className="mt-3 text-[11px] leading-5 text-ink-faint">Conceptual model only; these blocks do not claim that the corresponding services or routes already exist in your deployed app.</p>
            </div>
          </div>
        </section>

        <section className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-2xl border border-edge bg-panel p-4 sm:p-5">
            <div className="flex items-center gap-2"><ShieldAlert className="h-4 w-4 text-cyan" /><h2 className="font-semibold">Security Observatory</h2></div>
            <p className="mt-1 text-xs text-ink-muted">Transparent, rule-based configuration checks—not a penetration test.</p>
            <div className="mt-4 space-y-2">{security.map((finding) => <div key={finding.id} className={"rounded-xl border p-3 " + severityClass(finding.severity)}><div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold">{finding.title}</p><span className="text-[9px] font-bold uppercase">{finding.severity}</span></div><p className="mt-1 text-xs leading-5 opacity-85">{finding.detail}</p><p className="mt-2 text-[11px] leading-5"><strong>Next:</strong> {finding.recommendation}</p></div>)}</div>
          </div>
          <div className="rounded-2xl border border-edge bg-panel p-4 sm:p-5">
            <div className="flex items-center gap-2"><Gauge className="h-4 w-4 text-cyan" /><h2 className="font-semibold">Scale & Load Reality</h2></div>
            <p className="mt-1 text-xs text-ink-muted">Planning estimate only; not a measured hosting capacity or guaranteed throughput.</p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              {[{label:"Peak concurrent users",value:scale.peakConcurrentUsers},{label:"Illustrative requests/min",value:scale.estimatedRequestsPerMinute},{label:"Illustrative worker slots",value:scale.illustrativeWorkerSlots},{label:"Estimated queued requests",value:scale.estimatedQueuedRequests}].map((item)=><div key={item.label} className="rounded-xl border border-edge bg-void/25 p-3"><p className="text-[10px] uppercase tracking-wide text-ink-faint">{item.label}</p><p className="mt-1 text-xl font-bold tabular-nums">{item.value}</p></div>)}
            </div>
            <div className="mt-3 rounded-xl border border-edge bg-void/25 p-3"><p className="text-xs font-semibold capitalize">Queue pressure: {scale.queuePressure}</p>{scale.assumptions.map((item)=><p key={item} className="mt-1 text-[11px] leading-5 text-ink-muted">• {item}</p>)}</div>
          </div>
        </section>

        <section className="grid gap-5 lg:grid-cols-[1fr_1fr]">
          <div className="rounded-2xl border border-edge bg-panel p-4 sm:p-5">
            <div className="flex items-center gap-2"><CircleAlert className="h-4 w-4 text-cyan" /><h2 className="font-semibold">Failure Observatory</h2></div>
            <p className="mt-1 text-xs text-ink-muted">Failure catalogue with signals, containment, and recovery guidance.</p>
            <div className="mt-4 space-y-2">{failureCatalog.map((failure) => <details key={failure.id} className="rounded-xl border border-edge bg-void/25 p-3"><summary className="cursor-pointer list-none text-xs font-semibold">{failure.title}<span className="float-right text-[9px] uppercase text-amber-300">{failure.severity}</span></summary><div className="mt-3 space-y-2 text-[11px] leading-5 text-ink-muted"><p><strong>Trigger:</strong> {failure.trigger}</p><p><strong>Signal:</strong> {failure.expectedSignal}</p><p><strong>Containment:</strong> {failure.containment}</p><p><strong>Recovery:</strong> {failure.recovery}</p></div></details>)}</div>
          </div>
          <div className="rounded-2xl border border-edge bg-panel p-4 sm:p-5">
            <div className="flex items-center gap-2"><FileText className="h-4 w-4 text-cyan" /><h2 className="font-semibold">Blueprint Studio</h2></div>
            <p className="mt-1 text-xs leading-5 text-ink-muted">Generate a draft architecture, data model, API outline, scenario plan, security review, scale assumptions, and implementation checklist.</p>
            <div className="mt-4 space-y-2">{blueprint.sections.map((section) => <div key={section.heading} className="rounded-xl border border-edge bg-void/25 p-3"><p className="text-xs font-semibold">{section.heading}</p><p className="mt-1 line-clamp-3 whitespace-pre-line text-[11px] leading-5 text-ink-muted">{section.body}</p></div>)}</div>
            <div className="mt-4 rounded-xl border border-edge bg-void/25 p-3">
              <p className="text-xs font-semibold">Blueprint structural verification</p>
              <div className="mt-2 space-y-1.5">{blueprint.verification.map((check) => <div key={check.id} className="flex items-start gap-2 text-[11px]"><span className={check.passed ? "text-emerald-300" : "text-amber-300"}>{check.passed ? "✓" : "!"}</span><span className="text-ink-muted">{check.detail}</span></div>)}</div>
            </div>
            <div className="mt-3 rounded-xl border border-edge bg-void/25 p-3">
              <p className="text-xs font-semibold">Developer Engine Integration</p>
              <p className="mt-1 text-[10px] text-ink-faint">Proposed tasks only · Human approval required · No repository writes</p>
              <div className="mt-2 space-y-2">{developerPlan.tasks.map((task) => <div key={task.id} className="rounded-lg border border-edge/70 p-2"><p className="text-[11px] font-semibold">{task.title}</p><p className="mt-1 text-[10px] leading-4 text-ink-muted">{task.description}</p></div>)}</div>
            </div>
            <div className="mt-3 rounded-xl border border-cyan/20 bg-cyan/5 p-3">
              <p className="text-xs font-semibold text-cyan">Optional AI Analysis</p>
              <p className="mt-1 text-[10px] leading-5 text-ink-muted">The explanation adapter is available for a future host-provided AI connection. It is not connected here; no provider is called, and AI cannot change deterministic simulation results.</p>
            </div>
            <button type="button" onClick={downloadBlueprint} className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-cyan/30 bg-cyan/10 px-4 text-sm font-semibold text-cyan transition hover:bg-cyan/15"><Download className="h-4 w-4" /> Export blueprint (.md)</button>
            <p className="mt-3 text-[10px] leading-5 text-ink-faint">Blueprint entities, endpoints, and diagrams are proposals generated from the inputs—not verified migrations, API routes, or production architecture. Review before implementation.</p>
          </div>
        </section>

        <footer className="rounded-2xl border border-edge bg-panel/70 p-4 text-[11px] leading-5 text-ink-faint">
          <strong className="text-ink-muted">Reality Twin limits:</strong> This version is a local deterministic planning and simulation tool. It does not inspect live production traffic, execute load tests against your services, perform penetration testing, write Supabase data, create migrations, or automatically modify application code. AI assistance can be added later as an optional interpretation layer; simulation outcomes remain code-determined.
        </footer>
      </div>
    </main>
  );
}
