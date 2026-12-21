"use client";

import { KeyRound, ShieldCheck, X } from "lucide-react";
import { TOKEN_LABEL, type EphemeralTokenKind } from "@/lib/ephemeralTokens";

export function SecretDetectedModal({
  open,
  kind,
  signedIn,
  error,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  kind: EphemeralTokenKind | null;
  signedIn: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!open || !kind) return null;
  const label = TOKEN_LABEL[kind];

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-ink/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Token detected">
      <section className="w-full max-w-sm rounded-2xl border border-cyan/25 bg-panel p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-cyan/10 text-cyan">
            <KeyRound className="h-5 w-5" />
          </div>
          <button onClick={onCancel} className="rounded-lg p-1 text-ink-faint transition hover:bg-void hover:text-ink" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <h2 className="mt-4 font-display text-lg font-bold text-ink">{label} token detected</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          The token was removed from your message. It was not sent to the AI model and it is not saved in your chat history.
        </p>
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-edge bg-void/60 p-3 text-xs leading-relaxed text-ink-muted">
          <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-400" />
          <span>
            Use it for this one task? KYVORIX keeps it in this browser tab only, uses it for read-only {label} checks, forgets it when the answer is done, and reminds you to revoke it.
          </span>
        </div>
        {!signedIn && <p className="mt-3 text-xs text-amber-300">Sign in to your KYVORIX account to use a token.</p>}
        {error && <p className="mt-3 text-xs text-red-400">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-lg px-3 py-2 text-sm font-medium text-ink-muted transition hover:bg-void hover:text-ink">
            Discard token
          </button>
          <button onClick={onConfirm} disabled={!signedIn} className="flex items-center gap-2 rounded-lg bg-cyan px-3 py-2 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50">
            <ShieldCheck className="h-4 w-4" />
            Use for this task
          </button>
        </div>
      </section>
    </div>
  );
}
