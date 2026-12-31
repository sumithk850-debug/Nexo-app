"use client";

import { useEffect, useState } from "react";
import { authenticatedFetch } from "@/lib/authFetch";
import type { ProgressLanguage } from "@/lib/progressSteps";

export interface CommandJobState {
  status: string;
  stepFailed: boolean;
  report: { problem: boolean; summary: string } | null;
}

const ACTIVE = new Set(["queued", "running"]);
const POLL_MS = 4_000;

/**
 * The real state of the command runs a reply started, so the timeline never calls a failed run a success.
 * For a run the reply did not see finish, the AI's summary of it is asked for once it does.
 */
export function useCommandJobs(jobIds: readonly string[], seenByReply: ReadonlySet<string>, lang: ProgressLanguage): Record<string, CommandJobState> {
  const [jobs, setJobs] = useState<Record<string, CommandJobState>>({});
  const key = jobIds.join(",");
  const seen = [...seenByReply].join(",");

  useEffect(() => {
    if (!key) return;
    let stopped = false;
    const timers: number[] = [];
    for (const id of key.split(",")) {
      let misses = 0;
      const poll = async () => {
        if (stopped) return;
        let again = true;
        try {
          if (document.visibilityState === "visible") {
            const response = await authenticatedFetch(`/api/command-execution?id=${id}`, { cache: "no-store" });
            const job = response.ok ? (await response.json())?.job : null;
            if (job && typeof job.status === "string") {
              const state: CommandJobState = {
                status: job.status,
                stepFailed: Array.isArray(job.progress) && job.progress.some((step: { conclusion?: string }) => step?.conclusion === "failure"),
                report: null,
              };
              if (!stopped) setJobs((previous) => ({ ...previous, [id]: { ...state, report: previous[id]?.report ?? null } }));
              again = ACTIVE.has(job.status);
              if (!again && !seen.split(",").includes(id) && !job.tasks?.includes("browse")) {
                const reported = await authenticatedFetch("/api/command-execution/report", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, lang }) });
                const report = reported.ok ? (await reported.json())?.report ?? null : null;
                if (!stopped && report) setJobs((previous) => ({ ...previous, [id]: { ...state, report } }));
              }
            } else if ((misses += 1) >= 3) again = false;
          }
        } catch { again = (misses += 1) < 10; }
        if (again && !stopped) timers.push(window.setTimeout(poll, POLL_MS));
      };
      void poll();
    }
    return () => { stopped = true; timers.forEach((timer) => window.clearTimeout(timer)); };
  }, [key, seen, lang]);

  return jobs;
}
