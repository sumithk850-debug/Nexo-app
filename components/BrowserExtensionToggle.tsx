"use client";

import { useEffect, useState } from "react";
import { Power } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

export function BrowserExtensionToggle({
  userId,
  onChange,
}: {
  userId?: string;
  onChange?: (enabled: boolean) => void;
}) {
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setLoading(true);
    void authenticatedFetch(`/api/browser/extension-toggle?userId=${encodeURIComponent(userId)}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error ?? "Could not load status.");
        if (!cancelled) {
          const next = data.enabled !== false;
          setEnabled(next);
          onChange?.(next);
        }
      })
      .catch(() => {
        if (!cancelled) setError("Could not load browser extension setting.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function toggle() {
    if (!userId || saving || loading) return;
    const next = !enabled;
    setSaving(true);
    setError(null);
    try {
      const response = await authenticatedFetch("/api/browser/extension-toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, enabled: next }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Could not save setting.");
      const saved = data.enabled === true;
      setEnabled(saved);
      onChange?.(saved);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("kyvorix:browser-extension-toggle", { detail: { enabled: saved } }));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save setting.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 border-t border-cyan/15 pt-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2 text-xs text-ink-muted">
          <Power className="h-3.5 w-3.5 shrink-0" />
          <span>Allow KYVORIX to use Browser Extension</span>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${enabled ? "bg-emerald-500/10 text-emerald-400" : "bg-ink-faint/10 text-ink-muted"}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${enabled ? "bg-emerald-400" : "bg-current"}`} />
            {enabled ? "ON" : "OFF"}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={enabled ? "Turn Browser Extension off" : "Turn Browser Extension on"}
            onClick={() => void toggle()}
            disabled={!userId || saving || loading}
            className={`relative h-7 w-12 rounded-full p-[3px] shadow-inner transition-colors ${enabled ? "bg-cyan" : "bg-ink-faint/30"} disabled:cursor-not-allowed disabled:opacity-40`}
          >
            <span className={`block h-5 w-5 rounded-full bg-white shadow-md transition-transform duration-200 ${enabled ? "translate-x-[22px]" : "translate-x-0"}`} />
          </button>
        </div>
      </div>
      {error && <p className="mt-2 text-[11px] text-red-300">{error}</p>}
    </div>
  );
}
