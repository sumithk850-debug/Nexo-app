"use client";

import { useState, useEffect, useCallback } from "react";
import { FolderGit2, Check, RefreshCw } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

interface Repo {
  id: number;
  name: string;
  fullName: string;
  private: boolean;
  defaultBranch: string;
  updatedAt: string;
}

export function RepoSelector({ userId }: { userId: string }) {
  const [repos, setRepos] = useState<Repo[]>([]);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRepos = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authenticatedFetch(`/api/github/repos?userId=${userId}`);
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Could not load repositories. Refresh GitHub access and try again.");
      if (Array.isArray(data?.repos)) {
        setRepos(data.repos);
        setSelectedRepo(data.selectedRepo ?? null);
        setError(data.staleSelectedRepo
          ? `The previously selected repository (${data.staleSelectedRepo}) is no longer available. Please select a repository from this list.`
          : null);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load repositories. Refresh GitHub access and try again.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadRepos();
  }, [loadRepos]);

  async function handleSelectAllRepos() {
    setSwitching("__all__");
    setError(null);
    try {
      const response = await authenticatedFetch("/api/github/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, repoFullName: null }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? "Could not enable access to all installed repositories.");
      setSelectedRepo(null);
    } catch (selectionError) {
      setError(selectionError instanceof Error ? selectionError.message : "Could not enable all repositories.");
    } finally {
      setSwitching(null);
    }
  }

  async function handleSelectRepo(repoFullName: string) {
    setSwitching(repoFullName);
    setError(null);
    try {
      const response = await authenticatedFetch("/api/github/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, repoFullName }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error ?? "Could not select this repository.");
      }
      setSelectedRepo(repoFullName);
    } catch (selectionError) {
      setError(selectionError instanceof Error ? selectionError.message : "Could not select this repository.");
    } finally {
      setSwitching(null);
    }
  }

  if (loading) {
    return <p className="mt-2 text-xs text-ink-faint">Loading your repositories…</p>;
  }

  if (repos.length === 0) {
    return (
      <div className="mt-2 space-y-1">
        {error && <p className="text-xs text-red-300">{error}</p>}
        <p className="text-xs text-ink-faint">No repositories are included in the connected GitHub App installation yet. Add repositories in GitHub App settings, then refresh.</p>
      </div>
    );
  }

  return (
    <div className="mt-2 space-y-1">
      {error && <p className="rounded-md border border-red-400/30 bg-red-400/10 px-2.5 py-2 text-xs text-red-200">{error}</p>}
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs text-ink-muted">Choose the repository scope for KYVORIX:</p>
        <button
          onClick={loadRepos}
          className="text-ink-faint hover:text-ink"
          aria-label="Refresh repositories"
        >
          <RefreshCw className="h-3 w-3" />
        </button>
      </div>

      <button
        type="button"
        onClick={handleSelectAllRepos}
        disabled={switching !== null}
        aria-pressed={selectedRepo === null}
        className={`mb-2 flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left transition ${selectedRepo === null ? "border-cyan bg-cyan/10" : "border-edge bg-void hover:border-cyan/30"}`}
      >
        <div className="min-w-0">
          <p className="text-xs font-semibold text-ink">All Repositories</p>
          <p className="text-[10px] text-ink-faint">Allow access to every repository included in your GitHub App installation</p>
        </div>
        {selectedRepo === null && <Check className="h-4 w-4 flex-shrink-0 text-cyan" />}
      </button>
      <div className="max-h-64 space-y-1 overflow-y-auto">
        {repos.map((repo) => {
          const isSelected = selectedRepo === repo.fullName;
          const isSwitching = switching === repo.fullName;
          return (
            <button
              key={repo.id}
              onClick={() => handleSelectRepo(repo.fullName)}
              disabled={switching !== null}
              className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left transition ${
                isSelected
                  ? "border-cyan bg-cyan/10"
                  : "border-edge bg-void hover:border-cyan/30"
              }`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <FolderGit2 className="h-3.5 w-3.5 flex-shrink-0 text-ink-faint" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-ink">{repo.name}</p>
                  <p className="truncate text-[10px] text-ink-faint">
                    {repo.private ? "Private" : "Public"} · {repo.defaultBranch}
                  </p>
                </div>
              </div>
              {isSelected && (
                <Check className="h-4 w-4 flex-shrink-0 text-cyan" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
