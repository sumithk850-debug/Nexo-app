"use client";

import { useState } from "react";
import { CheckCircle2, ExternalLink, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";
import type { TokenRequest } from "@/lib/tokenRequestBlock";

/**
 * Secure panel for a short-lived, read-only token for one repository.
 * The token goes straight to the server over HTTPS and is never added to the chat.
 */
export function SecretTokenCard({ request }: { request: TokenRequest }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedUntil, setSavedUntil] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !token.trim()) return;
    setBusy(true);
    setError("");
    try {
      const response = await authenticatedFetch("/api/github/repo-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repository: request.repository, token: token.trim() }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(typeof payload?.error === "string" ? payload.error : "Could not save the token.");
        return;
      }
      setToken("");
      setSavedUntil(typeof payload?.expiresAt === "string" ? payload.expiresAt : "");
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (savedUntil !== null) {
    return (
      <section className="my-2 rounded-2xl border border-emerald-400/30 bg-emerald-400/[0.06] px-4 py-3 text-emerald-300" aria-live="polite">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="min-w-0 text-xs leading-5">
            <p className="text-sm font-semibold text-ink">Token saved securely</p>
            <p className="text-ink-muted">
              <span className="font-mono">{request.repository}</span> can now be cloned
              {savedUntil ? ` until ${new Date(savedUntil).toLocaleDateString()}` : ""}. The token expires on its own. Send your request again to start the task.
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="my-2 rounded-2xl border border-amber-300/30 bg-amber-300/[0.06] px-4 py-3 text-amber-200" aria-live="polite">
      <form onSubmit={submit} autoComplete="off" className="flex items-start gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-current/20 bg-void/40">
          <KeyRound className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">Secure token needed</p>
          <p className="mt-1 text-xs leading-5 text-ink-muted">
            To clone <span className="font-mono">{request.repository}</span>, paste a read-only GitHub token <b>here</b>, never in the chat.
            Create a fine-grained token for only this repository with <b>Contents: Read-only</b> and an expiry of <b>30 days</b>.{" "}
            <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center gap-1 font-semibold text-current underline underline-offset-4 sm:min-h-0 sm:no-underline sm:hover:underline">
              Create token <ExternalLink className="h-3 w-3" />
            </a>
          </p>
          <input
            type="password"
            name="kyvorix-repo-token"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            placeholder="github_pat_…"
            aria-label={`GitHub token for ${request.repository}`}
            className="mt-2 min-h-[44px] w-full rounded-xl border border-current/25 bg-void/40 px-3 py-2 font-mono text-base text-ink outline-none focus:border-current/60 sm:min-h-0 sm:text-xs"
          />
          {error && <p className="mt-2 text-xs text-rose-300" role="alert">{error}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button type="submit" disabled={busy || !token.trim()} className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-current/30 bg-void/40 px-4 text-sm font-semibold text-ink disabled:opacity-50 sm:min-h-0 sm:w-auto sm:px-3 sm:py-1.5 sm:text-xs">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              Save securely
            </button>
            <span className="text-[10px] text-ink-faint">Encrypted, used only to clone this repository, auto-expires.</span>
          </div>
        </div>
      </form>
    </section>
  );
}
