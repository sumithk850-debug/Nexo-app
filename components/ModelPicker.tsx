"use client";

import { NEXO_MODELS, type NexoModelId } from "@/lib/models";
import { Lock, Check, Gauge, Zap, Brain, Sparkles } from "lucide-react";

const ICONS = { "nexio-1.1": Zap, "spadec-3.5": Brain, "velox-2.0": Gauge, "brainex-10.8": Sparkles } as const;

export function ModelPicker({
  selected,
  onSelect,
  unlockedTiers,
}: {
  selected: NexoModelId;
  onSelect: (id: NexoModelId) => void;
  unlockedTiers: string[];
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {NEXO_MODELS.map((mode) => {
        const locked = !unlockedTiers.includes(mode.tier);
        const active = selected === mode.id;
        const Icon = ICONS[mode.id as keyof typeof ICONS] ?? Zap;
        return (
          <button
            key={mode.id}
            type="button"
            onClick={() => !locked && onSelect(mode.id)}
            aria-disabled={locked}
            aria-pressed={active}
            title={locked ? "Available with Pro or Ultra" : mode.tagline}
            className={`group flex min-h-12 items-center justify-between rounded-xl border px-3 py-2.5 text-left transition ${active ? "border-cyan/30 bg-cyan/10" : "border-edge hover:bg-panel-raised/60"} ${locked ? "cursor-not-allowed opacity-50" : ""}`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Icon className={`h-4 w-4 flex-shrink-0 ${active ? "text-cyan" : "text-ink-muted"}`} />
              <span className="min-w-0">
                <span className={`flex items-center gap-1.5 truncate text-sm font-semibold ${active ? "text-cyan" : "text-ink"}`}>
                  <span className="truncate">{mode.name}</span>
                  {mode.isNew && (
                    <span className="flex-shrink-0 rounded-full border border-cyan/35 bg-cyan/15 px-1.5 py-0.5 font-mono text-[8px] font-bold leading-none tracking-wider text-cyan">
                      NEW
                    </span>
                  )}
                </span>
                <span className="block truncate text-xs text-ink-muted">{mode.tagline}</span>
              </span>
            </span>
            {locked ? <Lock className="ml-2 h-3.5 w-3.5 flex-shrink-0 text-ink-faint" /> : active ? <Check className="ml-2 h-4 w-4 flex-shrink-0 text-cyan" /> : null}
          </button>
        );
      })}
    </div>
  );
}
