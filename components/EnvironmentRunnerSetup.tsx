"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, CheckCircle2, GitPullRequest, Loader2, ShieldCheck, AlertCircle, KeyRound } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

/** The setup card is shown only while the runner is missing; once it is installed a one-line status remains. */
export function EnvironmentRunnerSetup() {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(true);
  const [loading, setLoading] = useState(false);
  const [openingPermissions, setOpeningPermissions] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pullRequestUrl, setPullRequestUrl] = useState("");
  const [showPermissionSetup, setShowPermissionSetup] = useState(false);

  const checkInstalled = useCallback(async () => {
    try {
      const response = await authenticatedFetch("/api/command-execution/install");
      const payload = await response.json().catch(() => ({}));
      if (response.ok && typeof payload.installed === "boolean") setInstalled(payload.installed);
    } catch {
      // Keep the setup card available when the check itself fails.
    } finally { setChecking(false); }
  }, []);

  useEffect(() => {
    void checkInstalled();
    // The user merges the installation pull request on GitHub and then comes back to this screen.
    const recheck = () => { if (document.visibilityState === "visible") void checkInstalled(); };
    document.addEventListener("visibilitychange", recheck);
    return () => document.removeEventListener("visibilitychange", recheck);
  }, [checkInstalled]);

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
      if (payload.alreadyInstalled) setInstalled(true);
      else if (typeof payload.pullRequestUrl === "string") {
        setPullRequestUrl(payload.pullRequestUrl);
        setNotice("A workflow installation pull request is ready. Review and merge it in GitHub; KYVORIX will not merge it for you.");
      } else setNotice("The installation branch was created. Check GitHub for the workflow review.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not prepare the repository runner.");
    } finally { setLoading(false); }
  }

  async function updateAppPermissions() {
    if (openingPermissions) return;
    setOpeningPermissions(true);
    setError("");
    try {
      const response = await authenticatedFetch("/api/github/app-install", { method: "POST" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload.authorizationUrl !== "string") throw new Error(payload.error || "Could not open GitHub App installation settings.");
      window.location.assign(payload.authorizationUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open GitHub App installation settings.");
      setOpeningPermissions(false);
    }
  }

  async function reconnectOAuth() {
    if (reconnecting) return;
    setReconnecting(true);
    setError("");
    try {
      const response = await authenticatedFetch("/api/github/login", { method: "POST" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload.authorizationUrl !== "string") throw new Error(payload.error || "Could not start GitHub reconnection.");
      window.location.assign(payload.authorizationUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start GitHub reconnection.");
      setReconnecting(false);
    }
  }

  if (checking) return <p className="mt-2 text-[11px] text-ink-faint">Checking runner…</p>;
  if (installed) {
    return (
      <p role="status" className="mt-2 flex items-center gap-1.5 text-[11px] text-emerald-500">
        <CheckCircle2 className="h-3.5 w-3.5 flex-shrink-0" /> Runner installed
      </p>
    );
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
      <button type="button" onClick={installRunner} disabled={loading} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-cyan/30 bg-cyan/10 px-3 py-2 text-xs font-semibold text-cyan transition hover:bg-cyan/15 disabled:cursor-not-allowed disabled:opacity-50">
        {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitPullRequest className="h-3.5 w-3.5" />}
        {loading ? "Preparing installation…" : "Prepare runner installation"}
      </button>
      {notice && <p role="status" className="mt-2 text-[11px] leading-5 text-emerald-400">{notice}</p>}
      {pullRequestUrl && <a href={pullRequestUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-cyan hover:underline">Review installation PR <ExternalLink className="h-3 w-3" /></a>}
      {error && <p role="alert" className="mt-2 flex items-start gap-1.5 text-[11px] leading-5 text-red-400"><AlertCircle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" /> {error}</p>}
      {showPermissionSetup && (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-ink"><KeyRound className="h-3.5 w-3.5 text-cyan" /> GitHub Permission Setup</div>
          <p className="mt-1 text-[11px] leading-5 text-ink-muted">GitHub denied a required repository permission. Review the permissions below, update the GitHub App installation, then retry.</p>
          <ol className="mt-2 list-decimal space-y-1 pl-4 text-[11px] leading-5 text-ink-muted">
            <li>Open the GitHub App installation settings and select the repository currently selected in KYVORIX.</li>
            <li>Confirm these repository permissions are granted:
              <ul className="mt-1 list-disc space-y-1 pl-4">
                <li><strong>Contents — Read and write</strong> (create the installation branch and repository files).</li>
                <li><strong>Workflows — Read and write</strong> (create files under <code>.github/workflows</code>).</li>
                <li><strong>Actions — Read and write</strong> (dispatch, inspect and cancel runner workflows).</li>
                <li><strong>Pull requests — Read and write</strong> (open the installation review pull request).</li>
                <li><strong>Metadata — Read-only</strong> (GitHub requires this and grants it automatically).</li>
              </ul>
            </li>
            <li>Save the updated permissions on GitHub. If GitHub asks you to approve new permissions, approve them.</li>
            <li>Return to KYVORIX and retry <strong>Prepare runner installation</strong>.</li>
          </ol>
          <button type="button" onClick={updateAppPermissions} disabled={openingPermissions} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-cyan/30 bg-cyan/10 px-3 py-2 text-xs font-semibold text-cyan disabled:opacity-50">
            {openingPermissions ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
            {openingPermissions ? "Opening GitHub…" : "Update GitHub App permissions"}
          </button>
          <p className="mt-3 text-[11px] leading-5 text-ink-muted">If you use GitHub OAuth instead of the GitHub App, reconnect GitHub and approve the <strong>repo</strong> and <strong>workflow</strong> scopes. KYVORIX stores the encrypted connection server-side; never paste tokens into chat.</p>
          <button type="button" onClick={reconnectOAuth} disabled={reconnecting} className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-edge bg-void px-3 py-2 text-xs font-semibold text-ink disabled:opacity-50">
            {reconnecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
            {reconnecting ? "Reconnecting…" : "Reconnect GitHub with workflow access"}
          </button>
          <p className="mt-2 text-[11px] leading-5 text-ink-muted">GitHub permissions are checked by the server for the selected repository. This setup panel appears only after an installation permission failure.</p>
        </div>
      )}
    </div>
  );
}
