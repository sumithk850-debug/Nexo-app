"use client";

import { AlertCircle, AlertTriangle, Check, Circle, Loader2 } from "lucide-react";
import type { MetricCard, RichStep, StepKind } from "@/lib/richBlocks";

const STEP_ICON: Record<StepKind, typeof Check> = { done: Check, progress: Loader2, warning: AlertTriangle, error: AlertCircle, pending: Circle };

export function MetricCards({ cards }: { cards: MetricCard[] }) {
  return (
    <div className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-3" data-rich-cards={cards.length}>
      {cards.map((card, index) => (
        <div key={index} className={`kvx-card kvx-tone-${card.tone} min-w-0 rounded-2xl p-3`}>
          <div className={`kvx-tone-ink break-words font-bold leading-tight ${card.value.length > 12 ? "text-sm" : "text-xl"}`}>{card.value}</div>
          <div className="mt-1 break-words text-[11px] font-semibold uppercase leading-4 tracking-wide text-ink-muted">{card.label}</div>
        </div>
      ))}
    </div>
  );
}

export function StepList({ steps }: { steps: RichStep[] }) {
  return (
    <ol className="my-3 !ml-0 list-none space-y-2 !pl-0" data-rich-steps={steps.length}>
      {steps.map((step, index) => {
        const Icon = STEP_ICON[step.state];
        return (
          <li key={index} className={`kvx-step kvx-tone-${step.tone} m-0 rounded-2xl p-3`}>
            <div className="flex items-start gap-2">
              <Icon className="kvx-tone-ink mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="break-words text-sm font-semibold text-ink">{step.title}<span className="sr-only"> ({step.state})</span></div>
                {step.detail && <div className="mt-0.5 break-words text-[13px] leading-5 text-ink-muted">{step.detail}</div>}
                {step.percent !== null && (
                  <div className="mt-2 flex items-center gap-2">
                    <div role="progressbar" aria-valuenow={step.percent} aria-valuemin={0} aria-valuemax={100} className="h-1.5 flex-1 overflow-hidden rounded-full bg-edge">
                      <div className="kvx-tone-fill h-full rounded-full" style={{ width: `${step.percent}%` }} />
                    </div>
                    <span className="kvx-tone-ink text-xs font-semibold tabular-nums">{step.percent}%</span>
                  </div>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
