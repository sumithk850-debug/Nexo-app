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
  if (provider === "github") return operation === "github_read_file" ? FileSearch : operation === "github_list_files" ? FolderTree : Github;
  if (provider === "supabase") return Database;
  if (provider === "vercel") return Rocket;
  if (provider === "wikipedia" || provider === "research") return Search;
  return Globe2;
}

function toneForPhase(phase: ActionPhase) {
  if (phase === "succeeded") return { border: "border-emerald-400/30", tint: "bg-emerald-400/[0.055]", text: "text-emerald-300", icon: CheckCircle2 };
  if (phase === "failed" || phase === "cancelled") return { border: "border-rose-400/30", tint: "bg-rose-400/[0.055]", text: "text-rose-200", icon: AlertCircle };
  if (phase === "needs_approval" || phase === "needs_connection") return { border: "border-amber-300/30", tint: "bg-amber-300/[0.055]", text: "text-amber-200", icon: ShieldCheck };
  return { border: "border-cyan/30", tint: "bg-cyan/[0.055]", text: "text-cyan", icon: Loader2 };
}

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
  const running = phase === "queued" || phase === "running" || phase === "verifying";
  const status = getActionStatusLabel(phase);
  const title = getToolDisplayLabel(operation);

  return (
    <section
      className={`my-2 w-full min-w-0 overflow-hidden rounded-2xl border ${tone.border} ${tone.tint} shadow-[0_10px_28px_rgba(0,0,0,0.12)]`}
      aria-live="polite"
    >
      <div className={`flex min-w-0 items-start gap-3 ${compact ? "px-3 py-2.5" : "px-3.5 py-3"}`}>
        <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-current/20 bg-void/35 ${tone.text}`}>
          <StatusIcon className={`h-4 w-4 ${running && phase !== "queued" ? "animate-spin motion-reduce:animate-none" : ""}`} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className={`inline-flex min-w-0 items-center gap-1.5 text-[11px] font-bold ${tone.text}`}>
              <ProviderIcon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{PROVIDER_LABELS[provider]}</span>
            </span>
            <span className={`shrink-0 rounded-full border border-current/20 bg-void/25 px-2 py-0.5 text-[10px] font-semibold ${tone.text}`}>
              {status}
            </span>
          </div>
          <p className="mt-1 break-words text-sm font-semibold leading-5 text-ink">{title}</p>
          <p className="mt-1 break-words text-xs leading-5 text-ink-muted">{summary}</p>
          {(repository || target || verification !== "none") && (
            <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5 text-[10px] text-ink-faint">
              {repository && <span className="max-w-full truncate rounded-md border border-edge/70 bg-void/25 px-2 py-1" title={repository}>{repository}</span>}
              {target && <span className="max-w-full break-words rounded-md border border-edge/70 bg-void/25 px-2 py-1 font-mono leading-4" title={target}>{target}</span>}
              {verification !== "none" && <span className="rounded-md border border-current/15 px-2 py-1">{getVerificationLabel(verification)}</span>}
            </div>
          )}
          {url && (
            <a href={url} target="_blank" rel="noopener noreferrer" className={`mt-2 inline-flex max-w-full items-center gap-1.5 text-[11px] font-semibold ${tone.text} underline-offset-4 hover:underline`}>
              <span className="truncate">Open source</span>
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
