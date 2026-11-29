"use client";

import { useState } from "react";
import { ExternalLink, GitPullRequest, Loader2, ShieldCheck, KeyRound, AlertCircle } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

export function EnvironmentRunnerSetup() {
  const [loading, setLoading] = useState(false);
  const [savingToken, setSavingToken] = useState(false);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pullRequestUrl, setPullRequestUrl] = useState("");
  const [showPermissionSetup, setShowPermissionSetup] = useState(false);

  async function saveToken() {
    if (savingToken || !token.trim()) return;
    setSavingToken(true);
    setError("");
    setNotice("");
    try {
      const response = await authenticatedFetch("/api/settings/github/personal-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.trim() }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not save the GitHub token.");
      setToken("");
      setNotice("GitHub token verified and encrypted securely. Retry the runner installation.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the GitHub token.");
    } finally {
      setSavingToken(false);
    }
  }

  async function installRunner() {
    if (loading) return;
    setLoading(true);
    setError("");
    setNotice("");
    setPullRequestUrl("");
    setShowPermissionSetup(false);
    try {
      const response = await authenticatedFetch("/api/command-execution/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.error || "Could not prepare the repository runner.");
        setShowPermissionSetup(payload.permissionRequired === true);
        return;
      }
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
      {error && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-[11px] leading-5 text-red-400">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" /> {error}
        </p>
      )}

      {showPermissionSetup && (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-ink">
            <KeyRound className="h-3.5 w-3.5 text-cyan" /> GitHub Permission Setup
          </div>
          <p className="mt-1 text-[11px] leading-5 text-ink-muted">
            GitHub denied a required repository permission. Create a fine-grained personal access token and grant access only to the repository selected above.
          </p>
          <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-cyan hover:underline">
            Generate a fine-grained personal access token <ExternalLink className="h-3 w-3" />
          </a>
          <ol className="mt-2 list-decimal space-y-1 pl-4 text-[11px] leading-5 text-ink-muted">
            <li>Select <strong>Only select repositories</strong>, then choose the repository selected in KYVORIX.</li>
            <li>Under <strong>Repository permissions</strong>, set:
              <ul className="mt-1 list-disc space-y-1 pl-4">
                <li><strong>Actions — Read and write</strong> (to dispatch and monitor runner jobs).</li>
                <li><strong>Contents — Read and write</strong> (to create the installation branch and access repository files).</li>
                <li><strong>Workflows — Read and write</strong> (to add the workflow under <code>.github/workflows</code>).</li>
                <li><strong>Pull requests — Read and write</strong> (to open the installation review).</li>
                <li><strong>Metadata — Read-only</strong> (GitHub grants this automatically).</li>
              </ul>
            </li>
            <li>Choose an expiry date and generate the token.</li>
            <li>Paste the token below and select <strong>Save GitHub Token Securely</strong>.</li>
            <li>Retry <strong>Prepare runner installation</strong>.</li>
          </ol>
          <p className="mt-2 text-[11px] leading-5 text-ink-muted">
            KYVORIX verifies access to the selected repository and encrypts the token before storage. The token is not displayed again. Never share it in chat or screenshots.
          </p>
          <input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder="Paste your fine-grained personal access token"
            aria-label="GitHub fine-grained personal access token"
            className="mt-2 w-full rounded-lg border border-edge bg-void px-3 py-2 text-xs text-ink outline-none focus:border-cyan/60"
          />
          <button
            type="button"
            onClick={saveToken}
            disabled={savingToken || !token.trim()}
            className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-cyan/30 bg-cyan/10 px-3 py-2 text-xs font-semibold text-cyan disabled:opacity-50"
          >
            {savingToken ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
            {savingToken ? "Verifying and saving…" : "Save GitHub Token Securely"}
          </button>
        </div>
      )}
    </div>
  );
}
