"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  X,
  Eye,
  EyeOff,
  Pencil,
  Sparkles,
  Trash2,
  GitBranch,
  GitPullRequest,
  ExternalLink,
  RefreshCw,
  GitCommit,
  ShieldCheck,
} from "lucide-react";
import type { FileAction, FileActionType } from "@/lib/craftParser";

const TYPE_ICON: Record<FileActionType, typeof Pencil> = {
  reading: Eye,
  editing: Pencil,
  creating: Sparkles,
  deleting: Trash2,
};

const TYPE_LABEL: Record<FileActionType, string> = {
  reading: "Read",
  editing: "Edit",
  creating: "Create",
  deleting: "Delete",
};

const TYPE_COLOR: Record<FileActionType, string> = {
  reading: "text-blue-400",
  editing: "text-amber-400",
  creating: "text-green-400",
  deleting: "text-red-400",
};

const PROGRESS_STEPS = [
  "Checking the approved files…",
  "Preparing file changes…",
  "Preparing the repository update…",
  "Creating the GitHub commit…",
  "Confirming the branch update…",
];

export function ApprovalCard({
  actions,
  commitMessage,
  repoFullName,
  onApprove,
  onReject,
  status,
  errorDetail,
  progressStep,
  commitUrl,
  prUrl,
  onRetry,
  needsWriteAccess,
  onEnableWriteAccess,
}: {
  actions: FileAction[];
  commitMessage: string;
  repoFullName: string | null;
  onApprove: (mode: "direct" | "pr", branchName?: string) => void;
  onReject: () => void;
  status: "pending" | "approving" | "approved" | "rejected" | "error";
  errorDetail?: string | null;
  progressStep?: number;
  commitUrl?: string | null;
  prUrl?: string | null;
  onRetry?: () => void;
  needsWriteAccess?: boolean;
  onEnableWriteAccess?: () => void;
}) {
  // The proposed diff is the evidence behind approval, so keep it visible
  // instead of hiding the actual change behind a secondary click.
  const [diffOpen, setDiffOpen] = useState(true);
  const [diffReviewed, setDiffReviewed] = useState(true);
  const [selectedMode, setSelectedMode] = useState<"direct" | "pr">("pr");
  const [showBranchInput, setShowBranchInput] = useState(true);
  const [branchName, setBranchName] = useState(`kyvorix-review/${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}`);
  const [directAcknowledged, setDirectAcknowledged] = useState(false);

  const proposalActions = actions.filter((a) => {
    if (a.type === "reading") return false;
    if (a.diffRaw) return true;
    if (a.newContent?.trim()) return true;
    if (a.type === "deleting" || a.type === "creating") return true;
    return false;
  });

  if (proposalActions.length === 0) return null;

  const affectedPaths = Array.from(new Set(proposalActions.map((action) => action.filePath)));
  const hasDeletion = proposalActions.some((action) => action.type === "deleting");
  const hasCreation = proposalActions.some((action) => action.type === "creating");
  const risk = hasDeletion ? "High" : hasCreation || affectedPaths.length > 3 ? "Medium" : "Low";
  const riskClass = risk === "High"
    ? "border-red-400/30 bg-red-400/5 text-red-300"
    : risk === "Medium"
      ? "border-amber-300/30 bg-amber-300/5 text-amber-200"
      : "border-emerald-400/30 bg-emerald-400/5 text-emerald-300";

  const requiresDiffReview = !proposalActions.every((action) => action.type === "deleting");
  const canApprove = (!requiresDiffReview || diffReviewed) && (selectedMode !== "direct" || directAcknowledged);

  const handleApprove = () => {
    if (!canApprove) return;
    onApprove(selectedMode, selectedMode === "pr" ? branchName.trim() : undefined);
  };

  return (
    <div className="my-3 w-full min-w-0 overflow-hidden rounded-2xl border border-cyan/25 bg-panel/95 shadow-[0_18px_55px_rgba(0,0,0,0.2)] backdrop-blur-xl">
      {/* Header */}
      <div className="flex items-start gap-3 border-b border-edge/70 bg-gradient-to-br from-cyan/[0.10] via-panel to-indigo/[0.06] px-3.5 py-3.5 sm:px-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-cyan/25 bg-cyan/10"><AlertTriangle className="h-4 w-4 text-cyan" /></span>
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><p className="font-display text-sm font-bold text-ink">Approval workspace</p><span className="rounded-full border border-amber-300/25 bg-amber-300/10 px-2 py-0.5 text-[10px] font-semibold text-amber-200">Human review</span></div>
          <p className="mt-1 break-words text-xs leading-5 text-ink-muted">
            The agent prepared a repository change. Nothing is applied until you approve it.
          </p>
        </div>
      </div>

      <div className="space-y-3 p-3.5 sm:p-4">
        {/* Repository */}
        {repoFullName && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-ink-faint">Repository:</span>
            <span className="font-mono text-ink">{repoFullName}</span>
          </div>
        )}

        {/* Proposed changes */}
        <div>
          <p className="mb-1.5 text-xs font-semibold text-ink-muted">Proposed changes:</p>
          <div className="space-y-1.5">
            {proposalActions.map((action, i) => {
              const Icon = TYPE_ICON[action.type];
              return (
                <div key={i} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-edge/60 bg-void/20 px-2.5 py-2 text-xs">
                  <Icon className={`h-3.5 w-3.5 flex-shrink-0 ${TYPE_COLOR[action.type]}`} />
                  <span className={`font-medium ${TYPE_COLOR[action.type]}`}>
                    {TYPE_LABEL[action.type]}:
                  </span>
                  <span className="min-w-0 max-w-full break-words font-mono text-ink">{action.filePath}</span>
                  {action.linesChanged !== undefined && (
                    <span className="flex-shrink-0 text-ink-faint">
                      ({action.linesChanged} lines)
                    </span>
                  )}
                  {action.type === "deleting" && (
                    <span className="flex-shrink-0 rounded-full border border-red-500/40 px-2 py-0.5 text-[10px] text-red-400">
                      will be removed
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Read-only evidence summary for the approval decision. */}
        <div className="rounded-xl border border-cyan/20 bg-cyan/5 p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-cyan" />
              <p className="text-xs font-semibold text-ink">Kyvorix Reality Receipt</p>
            </div>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${riskClass}`}>Risk: {risk}</span>
          </div>
          <div className="mt-2 grid gap-2 text-[10px] text-ink-faint sm:grid-cols-2">
            <p><span className="text-ink-muted">Affected files:</span> {affectedPaths.length}</p>
            <p><span className="text-ink-muted">Approval scope:</span> listed files only</p>
          </div>
          <p className="mt-2 border-t border-cyan/10 pt-2 text-[10px] leading-relaxed text-ink-faint">
            This approval does not include credentials, unlisted files, database operations, or unrelated repositories.
          </p>
        </div>

        {/* Commit message */}
        {commitMessage && (
          <div className="rounded-lg border border-edge bg-void p-3">
            <p className="mb-1 text-[10px] font-semibold text-ink-faint">
              Commit message
            </p>
            <p className="font-mono text-xs text-ink">&quot;{commitMessage}&quot;</p>
          </div>
        )}

        {/* Mode selector (only in pending state) */}
        {status === "pending" && (
          <div className="rounded-lg border border-edge bg-void p-3">
            <p className="mb-2 text-[10px] font-semibold text-ink-faint">
              Release strategy
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => {
                  setSelectedMode("direct");
                  setShowBranchInput(false);
                }}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                  selectedMode === "direct"
                    ? "border-cyan/60 bg-cyan/10 text-cyan"
                    : "border-edge text-ink-muted hover:border-cyan/30 hover:text-ink"
                }`}
              >
                <GitCommit className="h-3.5 w-3.5" />
Apply directly
              </button>
              <button
                onClick={() => {
                  setSelectedMode("pr");
                  setShowBranchInput(true);
                  setBranchName(
                    `kyvorix-review/${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}`
                  );
                }}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                  selectedMode === "pr"
                    ? "border-cyan/60 bg-cyan/10 text-cyan"
                    : "border-edge text-ink-muted hover:border-cyan/30 hover:text-ink"
                }`}
              >
                <GitPullRequest className="h-3.5 w-3.5" />
Create review branch
              </button>
            </div>
            {showBranchInput && selectedMode === "pr" && (
              <div className="mt-2 flex items-center gap-2">
                <GitBranch className="h-3 w-3 flex-shrink-0 text-ink-faint" />
                <input
                  type="text"
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  placeholder="review-branch-name"
                  className="w-full rounded border border-edge bg-panel px-2 py-1.5 font-mono text-xs text-ink outline-none focus:border-cyan/50"
                />
              </div>
            )}
            {selectedMode === "direct" && (
              <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-lg border border-amber-300/25 bg-amber-300/5 p-2 text-[11px] text-amber-100">
                <input
                  type="checkbox"
                  checked={directAcknowledged}
                  onChange={(event) => setDirectAcknowledged(event.target.checked)}
                  className="mt-0.5 accent-cyan"
                />
                <span>I understand this applies the reviewed change directly to the default branch.</span>
              </label>
            )}
          </div>
        )}

        {/* Exact diff preview */}
        {!proposalActions.every((a) => a.type === "deleting") && (
          <button
            onClick={() => {
              setDiffOpen((open) => !open);
              setDiffReviewed(true);
            }}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-edge py-2 text-xs font-medium text-ink-muted transition hover:border-cyan/40 hover:text-ink"
          >
            {diffOpen ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {diffOpen ? "Hide exact change preview" : "Show exact change preview"}
          </button>
        )}

        {diffOpen && (
          <div className="max-h-80 space-y-3 overflow-y-auto rounded-lg border border-edge bg-void p-3">
            {proposalActions.map((action, i) => (
              <div key={i}>
                <p className="mb-1 font-mono text-[10px] text-cyan">{action.filePath}</p>
                {action.diffRaw ? (
                  <pre className="overflow-x-auto rounded bg-panel p-2 text-[11px] leading-relaxed">
                    {action.diffRaw.split("\n").map((line, j) => {
                      const cls = line.startsWith("-")
                        ? "text-red-400"
                        : line.startsWith("+")
                          ? "text-green-400"
                          : "text-ink-faint";
                      return (
                        <div key={j} className={cls}>
                          {line || " "}
                        </div>
                      );
                    })}
                  </pre>
                ) : (
                  <pre className="overflow-x-auto rounded bg-panel p-2 text-[11px] text-ink">
                    <code>{action.newContent ?? "(no preview available)"}</code>
                  </pre>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Action buttons */}
        {status === "pending" && (
          <div className="space-y-2 pt-1">
            {requiresDiffReview && !diffReviewed && (
              <p className="rounded-lg border border-amber-300/25 bg-amber-300/5 px-3 py-2 text-[11px] text-amber-100">Review the change details before approving this action.</p>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
            <button
              onClick={handleApprove}
              disabled={!canApprove}
              className="flex flex-1 items-center justify-center gap-2 rounded-full bg-green-600 py-2.5 text-sm font-semibold text-white transition hover:bg-green-500 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <GitCommit className="h-4 w-4" />
              {selectedMode === "pr" ? "Push branch & create PR" : "Push Changes to GitHub"}
              {selectedMode === "pr" && <GitPullRequest className="h-3.5 w-3.5" />}
            </button>
            <button
              onClick={onReject}
              className="flex flex-1 items-center justify-center gap-2 rounded-full border border-red-500/40 py-2.5 text-sm font-semibold text-red-400 transition hover:bg-red-500/10"
            >
              <X className="h-4 w-4" />
              Reject
            </button>
            </div>
          </div>
        )}

        {/* Progress state */}
        {status === "approving" && (
          <div className="rounded-xl border border-cyan/20 bg-cyan/[0.06] p-3">
            <div className="flex items-center gap-2 text-sm font-medium text-cyan">
              <RefreshCw className="h-4 w-4 animate-spin" />
              <span>{selectedMode === "pr" ? "Pushing branch and opening pull request…" : "Pushing approved changes to GitHub…"}</span>
            </div>
            <div className="mt-2 space-y-1">
              {PROGRESS_STEPS.map((step, i) => (
                <div
                  key={i}
                    className={`flex items-start gap-1.5 break-words text-[10px] ${
                    i < (progressStep ?? 0)
                      ? "text-green-400"
                      : i === (progressStep ?? 0)
                        ? "text-cyan"
                        : "text-ink-faint"
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  {step}
                  {i < (progressStep ?? 0) && " ✓"}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Approved state with links */}
        {status === "approved" && (
          <div className="space-y-2">
            <div className="rounded-lg bg-green-500/10 py-2.5 text-center text-sm font-medium text-green-400">
              ✅ Changes committed successfully
            </div>
            <div className="space-y-1">
              {commitUrl && (
                <a
                  href={commitUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 rounded-lg border border-green-500/20 bg-green-500/5 px-3 py-2 text-xs text-green-300 transition hover:bg-green-500/10"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  View commit
                </a>
              )}
              {prUrl && (
                <a
                  href={prUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 rounded-lg border border-purple-500/20 bg-purple-500/5 px-3 py-2 text-xs text-purple-300 transition hover:bg-purple-500/10"
                >
                  <GitPullRequest className="h-3.5 w-3.5" />
                  View review branch
                </a>
              )}
            </div>
          </div>
        )}

        {/* Rejected state */}
        {status === "rejected" && (
          <div className="rounded-lg bg-edge py-2.5 text-center text-sm font-medium text-ink-muted">
            Changes rejected
          </div>
        )}

        {/* Error state with retry */}
        {status === "error" && (
          <div className="space-y-2">
            <div className="rounded-lg bg-red-500/10 p-3 text-center">
              <p className="text-sm font-medium text-red-400">
                ❌ Commit failed
              </p>
              {errorDetail && (
                <p className="mt-1 max-h-24 overflow-auto break-words border-t border-red-500/20 pt-1.5 font-mono text-[10px] leading-relaxed text-red-300/80">
                  {errorDetail}
                </p>
              )}
            </div>
            {needsWriteAccess && onEnableWriteAccess && (
              <button
                onClick={onEnableWriteAccess}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-amber-500 py-2 text-xs font-semibold text-void transition hover:bg-amber-400"
              >
                Reconnect with write access
              </button>
            )}
            {onRetry && (
              <button
                onClick={onRetry}
                className="flex w-full items-center justify-center gap-2 rounded-full border border-cyan/40 py-2 text-xs font-medium text-cyan transition hover:bg-cyan/10"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
