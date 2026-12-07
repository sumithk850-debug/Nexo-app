"use client";

import {
  AlertCircle,
  CheckCircle2,
  Database,
  FileSearch,
  FolderTree,
  Github,
  Globe2,
  Loader2,
  Rocket,
  Search,
  ShieldCheck,
} from "lucide-react";
import type { ActionPhase, ActionProvider, VerificationLevel } from "@/lib/actionEngine";
import { getActionStatusLabel, getToolDisplayLabel, getVerificationLabel } from "@/lib/toolCallDisplay";

export interface ToolCallCardProps {
  provider: ActionProvider;
  operation: string;
  phase: ActionPhase;
  target?: string;
  summary: string;
  verification?: VerificationLevel;
  repository?: string;
  url?: string;
  compact?: boolean;
}

const PROVIDER_LABELS: Record<ActionProvider, string> = {
  github: "GitHub",
  supabase: "Supabase",
  vercel: "Vercel",
  browser: "Web",
  wikipedia: "Wikipedia",
  research: "Research",
  custom: "KYVORIX tool",
};

function providerIcon(provider: ActionProvider, operation: string) {
  if (provider === "github") return operation === "github_read_file" || operation === "github_read_files" ? FileSearch : operation === "github_list_files" ? FolderTree : Github;
  if (provider === "supabase") return Database;
  if (provider === "vercel") return Rocket;
  if (provider === "wikipedia" || provider === "research") return Search;
  return Globe2;
}

const PROVIDER_ACCENT: Record<ActionProvider, string> = {
  github: "text-slate-200 bg-slate-200/10 border-slate-200/20",
  supabase: "text-emerald-300 bg-emerald-400/10 border-emerald-400/25",
  vercel: "text-zinc-100 bg-zinc-100/10 border-zinc-100/20",
  browser: "text-sky-300 bg-sky-400/10 border-sky-400/25",
  wikipedia: "text-zinc-200 bg-zinc-200/10 border-zinc-200/20",
  research: "text-amber-300 bg-amber-400/10 border-amber-400/25",
  custom: "text-violet-300 bg-violet-400/10 border-violet-400/25",
};

function toneForPhase(phase: ActionPhase) {
  if (phase === "succeeded") return { border: "border-emerald-400/30", tint: "bg-emerald-400/[0.05]", text: "text-emerald-300", bar: "bg-emerald-400", icon: CheckCircle2 };
  if (phase === "failed" || phase === "cancelled") return { border: "border-rose-400/30", tint: "bg-rose-400/[0.05]", text: "text-rose-200", bar: "bg-rose-400", icon: AlertCircle };
  if (phase === "needs_approval" || phase === "needs_connection") return { border: "border-amber-300/30", tint: "bg-amber-300/[0.05]", text: "text-amber-200", bar: "bg-amber-300", icon: ShieldCheck };
  return { border: "border-cyan/30", tint: "bg-cyan/[0.05]", text: "text-cyan", bar: "bg-cyan", icon: Loader2 };
}

/** How far through Calling -> Checking -> Verified the action is (0-3). */
function stepsDone(phase: ActionPhase): number {
  if (phase === "succeeded") return 3;
  if (phase === "verifying") return 2;
  if (phase === "running") return 1;
  return 0;
}

const STEP_LABELS = ["Calling", "Checking", "Verified"] as const;

export function ToolCallCard({
  provider,
  operation,
  phase,
  target,
  summary,
  verification = "none",
  repository,
  url,
  compact = false,
}: ToolCallCardProps) {
  const tone = toneForPhase(phase);
  const StatusIcon = tone.icon;
  const ProviderIcon = providerIcon(provider, operation);
  const running = phase === "running" || phase === "verifying";
  const status = getActionStatusLabel(phase);
  const title = getToolDisplayLabel(operation);
  const done = stepsDone(phase);
  const problem = phase === "failed" || phase === "cancelled";
  const showSteps = !(phase === "needs_approval" || phase === "needs_connection" || phase === "queued");

  return (
    <section
      className={`relative my-2 w-full min-w-0 overflow-hidden rounded-2xl border ${tone.border} ${tone.tint} shadow-[0_10px_28px_rgba(0,0,0,0.12)]`}
      aria-live="polite"
      aria-busy={running}
      data-phase={phase}
    >
      <span aria-hidden className={`absolute inset-y-0 left-0 w-[3px] ${tone.bar} ${running ? "opacity-70" : "opacity-90"}`} />
      {running && (
        <span aria-hidden className="absolute inset-x-0 top-0 h-[2px] overflow-hidden">
          <span className={`block h-full w-1/3 ${tone.bar} animate-[kyvorix-sweep_1.4s_ease-in-out_infinite] motion-reduce:animate-none motion-reduce:w-full motion-reduce:opacity-40`} />
        </span>
      )}
      <div className={`flex min-w-0 items-start gap-3 ${compact ? "py-2.5 pl-4 pr-3" : "py-3 pl-4 pr-3.5"}`}>
        <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${PROVIDER_ACCENT[provider]}`}>
          <ProviderIcon className="h-[18px] w-[18px]" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <span className="min-w-0 truncate text-[11px] font-semibold text-ink-faint">{PROVIDER_LABELS[provider]}</span>
            <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border border-current/25 bg-void/30 py-0.5 pl-1.5 pr-2.5 text-[10px] font-semibold ${tone.text}`}>
              <StatusIcon className={`h-3 w-3 ${running ? "animate-spin motion-reduce:animate-none" : ""}`} />
              {status}
            </span>
          </div>
          <p className="mt-1 break-words text-sm font-semibold leading-5 text-ink">{title}</p>
          <p className={`mt-0.5 break-words text-xs leading-5 ${problem ? "text-rose-200/90" : "text-ink-muted"}`}>{summary}</p>
          {showSteps && (
            <ol className="mt-2.5 grid grid-cols-3 gap-1.5" aria-label="Progress">
              {STEP_LABELS.map((label, index) => {
                const reached = index < done;
                const failedHere = problem && index === Math.max(0, done);
                return (
                  <li key={label} className="min-w-0">
                    <span className={`block h-1 rounded-full ${failedHere ? "bg-rose-400/70" : reached ? tone.bar : "bg-ink-faint/25"} ${running && index === done ? "animate-pulse motion-reduce:animate-none" : ""}`} />
                    <span className={`mt-1 block truncate text-[10px] ${failedHere ? "text-rose-200" : reached ? tone.text : "text-ink-faint"}`}>{label}</span>
                  </li>
                );
              })}
            </ol>
          )}
          {(repository || target || verification !== "none") && (
            <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-1.5 text-[10px] text-ink-faint">
              {repository && <span className="max-w-full truncate rounded-md border border-edge/70 bg-void/25 px-2 py-1" title={repository}>{repository}</span>}
              {target && <span className="max-w-full break-words rounded-md border border-edge/70 bg-void/25 px-2 py-1 font-mono leading-4" title={target}>{target}</span>}
              {verification !== "none" && <span className={`rounded-md border border-current/20 px-2 py-1 ${verification === "result_checked" ? tone.text : ""}`}>{getVerificationLabel(verification)}</span>}
            </div>
          )}
          {url && (
            <a href={url} target="_blank" rel="noopener noreferrer" className={`mt-2 inline-flex min-h-[32px] max-w-full items-center gap-1.5 text-[11px] font-semibold ${tone.text} underline-offset-4 hover:underline`}>
              <span className="truncate">Open source</span>
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
