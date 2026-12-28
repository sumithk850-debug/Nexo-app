"use client";

import { useEffect, useRef, useState } from "react";
import { NEXO_MODELS, type NexoModelId } from "@/lib/models";
import { Check, ChevronDown, Gauge, Lock, Zap, Brain, Sparkles } from "lucide-react";

const MODE_ICONS: Partial<Record<NexoModelId, typeof Zap>> = {
  "nexio-1.1": Zap,
  "spadec-3.5": Brain,
  "velox-2.0": Gauge,
  "brainex-10.8": Sparkles,
};

export function ModelSelectorChip({
  selected,
  onSelect,
  unlockedTiers,
  className = "",
}: {
  selected: NexoModelId;
  onSelect: (id: NexoModelId) => void;
  unlockedTiers: string[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [lockedMessage, setLockedMessage] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const activeMode = NEXO_MODELS.find((mode) => mode.id === selected) ?? NEXO_MODELS[0];

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, []);

  function chooseMode(id: NexoModelId, tier: string) {
    if (!unlockedTiers.includes(tier)) {
      setLockedMessage(true);
      return;
    }
    onSelect(id);
    setLockedMessage(false);
    setOpen(false);
  }

  function ModeIcon({ id, className = "h-3.5 w-3.5" }: { id: NexoModelId; className?: string }) {
    const Icon = MODE_ICONS[id] ?? Zap;
    return <Icon className={className} aria-hidden="true" />;
  }

  return (
    <div className={`relative min-w-0 ${className}`} ref={ref}>
      {/* Mobile: dropdown menu */}
      <div className="md:hidden">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="flex min-h-9 sm:min-h-10 w-full min-w-0 items-center gap-1 rounded-xl border border-edge/80 bg-panel px-1.5 text-[11px] font-semibold text-ink shadow-sm transition hover:border-cyan/45 hover:bg-panel-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60"
        >
          <ModeIcon id={activeMode.id} className="h-3 w-3 flex-shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">{activeMode.name}</span>
          {activeMode.isNew && (
            <span className="flex-shrink-0 rounded-full border border-cyan/35 bg-cyan/15 px-1 py-0.5 font-mono text-[8px] font-bold leading-none tracking-wider text-cyan">
              NEW
            </span>
          )}
          <ChevronDown className={`h-3 w-3 flex-shrink-0 text-ink-muted transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        {open && (
          <div role="listbox" aria-label="Intelligence mode" className="absolute bottom-full right-0 z-50 mb-2 max-h-[min(60dvh,22rem)] w-[min(16rem,calc(100vw-5rem))] overflow-y-auto overscroll-contain rounded-2xl border border-edge bg-panel-raised p-1.5 shadow-xl">
            {NEXO_MODELS.map((mode) => {
              const locked = !unlockedTiers.includes(mode.tier);
              const selectedMode = mode.id === activeMode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="option"
                  aria-selected={selectedMode}
                  aria-disabled={locked}
                  onClick={() => chooseMode(mode.id, mode.tier)}
                  className={`flex min-h-11 w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition ${selectedMode ? "bg-cyan/10 text-cyan" : "text-ink hover:bg-void/60"} ${locked ? "opacity-55" : ""}`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <ModeIcon id={mode.id} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 text-xs font-semibold">
                        <span>{mode.name}</span>
                        {mode.isNew && (
                          <span className="rounded-full border border-cyan/35 bg-cyan/15 px-1.5 py-0.5 font-mono text-[8px] font-bold leading-none tracking-wider text-cyan">
                            NEW
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-[10px] text-ink-muted">{mode.tagline}</span>
                    </span>
                  </span>
                  {locked ? <Lock className="h-3.5 w-3.5 flex-shrink-0 text-ink-faint" /> : selectedMode ? <Check className="h-4 w-4 flex-shrink-0" /> : null}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Desktop: always-visible segmented selector, never a dropdown */}
      <div role="group" aria-label="Intelligence mode" className="hidden items-center gap-1 rounded-xl border border-edge/80 bg-panel/80 p-1 shadow-inner md:flex">
        {NEXO_MODELS.map((mode) => {
          const locked = !unlockedTiers.includes(mode.tier);
          const selectedMode = mode.id === activeMode.id;
          return (
            <button
              key={mode.id}
              type="button"
              onClick={() => chooseMode(mode.id, mode.tier)}
              aria-pressed={selectedMode}
              aria-disabled={locked}
              title={locked ? "Available with Pro or Ultra" : mode.tagline}
              className={`flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60 ${selectedMode ? "bg-cyan/10 text-cyan shadow-[inset_0_0_0_1px_rgba(0,229,255,0.18)]" : "text-ink-muted hover:bg-void/60 hover:text-ink"} ${locked ? "opacity-55" : ""}`}
            >
              <ModeIcon id={mode.id} className="h-3 w-3" />
              <span>{mode.name}</span>
              {mode.isNew && (
                <span className="rounded-full border border-cyan/35 bg-cyan/15 px-1.5 py-0.5 font-mono text-[8px] font-bold leading-none tracking-wider text-cyan">
                  NEW
                </span>
              )}
              {locked && <Lock className="h-3 w-3" />}
            </button>
          );
        })}
      </div>

      {lockedMessage && (
        <div role="status" className="absolute bottom-full right-0 z-50 mb-2 w-60 rounded-xl border border-amber-400/25 bg-panel-raised px-3 py-2 text-[11px] text-ink shadow-xl">
          Max mode is available with Pro or Ultra.
          <button type="button" onClick={() => setLockedMessage(false)} className="ml-2 font-semibold text-cyan">OK</button>
        </div>
      )}
    </div>
  );
}
