"use client";

import { useState } from "react";
import { ExternalLink, GitPullRequest, Loader2, ShieldCheck } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

export function EnvironmentRunnerSetup() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pullRequestUrl, setPullRequestUrl] = useState("");

  async function installRunner() {
    if (loading) return;
    setLoading(true);
    setError("");
    setNotice("");
    setPullRequestUrl("");
    try {
      const response = await authenticatedFetch("/api/command-execution/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not prepare the repository runner.");
      if (payload.alreadyInstalled) {
        setNotice("The KYVORIX runner workflow is already installed in the selected repository.");
      } else if (typeof payload.pullRequestUrl === "string") {
        setPullRequestUrl(payload.pullRequestUrl);
        setNotice("A workflow installation pull request is ready. Review and merge it in GitHub; KYVORIX will not merge it for you.");
      } else {
        setNotice("The installation branch was created. Check GitHub for the workflow review.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not prepare the repository runner.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-edge bg-void/70 p-3">
      <div className="flex items-start gap-2">
        <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan" />
        <div className="min-w-0">
          <p className="text-xs font-semibold text-ink">Universal Environment Runner</p>
          <p className="mt-1 text-[11px] leading-5 text-ink-muted">
            Install the read-only, four-hour GitHub Actions workflow in the selected repository. KYVORIX opens a review pull request; it never merges it automatically.
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={installRunner}
        disabled={loading}
        className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-cyan/30 bg-cyan/10 px-3 py-2 text-xs font-semibold text-cyan transition hover:bg-cyan/15 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitPullRequest className="h-3.5 w-3.5" />}
        {loading ? "Preparing installation…" : "Prepare runner installation"}
      </button>
      {notice && <p role="status" className="mt-2 text-[11px] leading-5 text-emerald-400">{notice}</p>}
      {pullRequestUrl && (
        <a href={pullRequestUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-cyan hover:underline">
          Review installation PR <ExternalLink className="h-3 w-3" />
        </a>
      )}
      {error && <p role="alert" className="mt-2 text-[11px] leading-5 text-red-400">{error}</p>}
    </div>
  );
}
