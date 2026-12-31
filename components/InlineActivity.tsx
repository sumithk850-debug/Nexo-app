"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, ChevronDown, Clock3, Layers, Loader2, Send, SkipForward, SlidersHorizontal } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";
import type { ActionEvent } from "@/lib/actionEngine";
import {
  buildActivityRows, formatTimelineDuration, isCommandOperation, groupActivityRows, groupSubtitle, groupTitle, timelineElapsedMs, timelineOutcome,
  type ActivityKind, type ActivityRow,
} from "@/lib/activityTimeline";
import { PROGRESS_UI_TEXT, type MessageProgress } from "@/lib/progressSteps";
import { latestPlanFromEvents, unfinishedPlanItems } from "@/lib/taskPlan";
import { useCommandJobs } from "@/lib/useCommandJobs";
import { BrowserLiveView } from "./BrowserLiveView";
import { ActivityRowView, CommandRunDetail, KIND_ICON, StatusMark } from "./ActivityRows";

const NO_EVENTS: readonly ActionEvent[] = [];
const FADE_IN = "motion-safe:animate-[kvx-activity-in_0.28s_ease-out]";

/** Compact, borderless chat-native group of related activity; expands inline. */
function TimelineGroup({ kind, rows, lang, streaming, clock }: { kind: ActivityKind; rows: ActivityRow[]; lang: "en" | "si"; streaming: boolean; clock: number }) {
  const ui = PROGRESS_UI_TEXT[lang];
  const liveCommand = rows.some((row) => row.kind === "command" && row.status === "running" && row.jobId);
  const [override, setOverride] = useState<boolean | null>(null);
  const expanded = override ?? liveCommand;
  const Icon = KIND_ICON[kind];
  const commandJobs = kind === "command" ? [...new Set(rows.flatMap((row) => (row.jobId ? [row.jobId] : [])))] : [];
  const failed = rows.some((row) => row.status === "failed");
  return (
    <div className={`min-w-0 ${FADE_IN}`} data-kind={kind} data-group="true">
      <button
        type="button"
        onClick={() => setOverride(!expanded)}
        aria-expanded={expanded}
        aria-label={`${groupTitle(kind, rows.length, lang)} — ${expanded ? ui.hideDetails : ui.openDetails}`}
        className="flex min-h-10 w-full min-w-0 items-center gap-2.5 py-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan"
      >
        <Icon className={`h-4 w-4 shrink-0 ${failed ? "text-rose-300" : "text-cyan"}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-semibold leading-5 text-ink">{groupTitle(kind, rows.length, lang)}</span>
          <span className="block text-xs leading-4 text-ink-faint">{groupSubtitle(kind, lang)}</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-ink-faint transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {expanded ? (
        <div className="ml-6 space-y-1 border-l border-edge/70 pl-3 py-1">
          {rows.map((row) => <ActivityRowView key={row.id} row={row} lang={lang} streaming={streaming} clock={clock} defaultOpen={row.status === "running" || row.status === "failed"} />)}
        </div>
      ) : (
        <ul className="ml-6 space-y-1 border-l border-edge/70 pl-3 py-1">
          {/* A command job shows its steps, each one touchable; several rows can be about the same job. */}
          {commandJobs.map((jobId) => (
            <li key={jobId} className="min-w-0 py-1">
              <CommandRunDetail jobId={jobId} lang={lang} streaming={streaming} compact />
            </li>
          ))}
          {rows.filter((row) => !(row.kind === "command" && row.jobId)).map((row) => (
            <li key={row.id} className="flex min-w-0 items-start gap-2 py-1" data-status={row.status}>
              <span className="min-w-0 flex-1">
                {row.target && <span className="block break-words text-[12.5px] font-medium leading-4 text-ink">{row.target}</span>}
                {(row.result || !row.target) && <span className={`mt-0.5 block break-words text-xs leading-5 ${row.status === "failed" ? "text-rose-200" : "text-ink-muted"}`}>{row.result ?? row.title}</span>}
              </span>
              <span className="mt-0.5"><StatusMark status={row.status} streaming={streaming} /></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Compact chat-native activity: narration stays in the conversation, while verified work details are expandable.
 * The timeline is collapsed by default so it never overwhelms a normal chat reply.
 */
export function InlineActivity({
  progress,
  actionEvents = NO_EVENTS,
  streaming,
  sessionId,
}: {
  progress?: MessageProgress;
  actionEvents?: readonly ActionEvent[];
  streaming: boolean;
  sessionId?: string;
}) {
  const lang = progress?.lang ?? "en";
  const ui = PROGRESS_UI_TEXT[lang];
  const [clock, setClock] = useState(() => Date.now());
  const [override, setOverride] = useState<boolean | null>(null);
  const [steeringLaneId, setSteeringLaneId] = useState<string | null>(null);
  const [steerDraft, setSteerDraft] = useState("");
  const [steerBusyId, setSteerBusyId] = useState<string | null>(null);
  const [laneNotes, setLaneNotes] = useState<Record<string, { skipped?: boolean; label?: string }>>({});
  const [browserStatuses, setBrowserStatuses] = useState<Record<string, string>>({});
  const handleBrowserStatus = useCallback((jobId: string, status: string) => {
    setBrowserStatuses((prev) => (prev[jobId] === status ? prev : { ...prev, [jobId]: status }));
  }, []);

  const browserJobIds = useMemo(
    () => [...new Set(actionEvents.filter((event) => event.details?.browser && event.details.jobId).map((event) => String(event.details!.jobId)))],
    [actionEvents],
  );
  const browserDoneIds = useMemo(
    () => new Set(actionEvents.filter((event) => event.details?.browserDone && event.details.jobId).map((event) => String(event.details!.jobId))),
    [actionEvents],
  );
  const browserFinishedStatuses = new Set(["done", "completed", "failed", "cancelled", "timed_out"]);
  const hasLiveBrowser = browserJobIds.some((id) => {
    const liveStatus = browserStatuses[id];
    if (liveStatus) return !browserFinishedStatuses.has(liveStatus);
    return !browserDoneIds.has(id);
  });
  const hasFailedBrowser = browserJobIds.some((id) => {
    const liveStatus = browserStatuses[id];
    return liveStatus === "failed" || liveStatus === "timed_out";
  });
  const hasCancelledBrowser = browserJobIds.some((id) => browserStatuses[id] === "cancelled");
  // Command runs report their own result: the tool call that started one succeeds even when the run fails.
  const commandJobIds = useMemo(
    () => [...new Set(actionEvents.filter((event) => isCommandOperation(event.operation) && event.details?.jobId && !event.details.browser).map((event) => String(event.details!.jobId)))],
    [actionEvents],
  );
  const seenByReply = useMemo(
    () => new Set(actionEvents.filter((event) => event.details?.jobDone && event.details.jobId).map((event) => String(event.details!.jobId))),
    [actionEvents],
  );
  const commandJobs = useCommandJobs(commandJobIds, seenByReply, lang);
  // The newest run decides: a later run that passed means the earlier failure was dealt with.
  const latestRun = commandJobs[commandJobIds[commandJobIds.length - 1] ?? ""];
  const commandRunning = latestRun?.status === "queued" || latestRun?.status === "running";
  const commandFailed = Boolean(latestRun && (latestRun.status === "failed" || latestRun.status === "timed_out" || latestRun.stepFailed || latestRun.report?.problem));
  const reports = commandJobIds.flatMap((id) => (commandJobs[id]?.report ? [{ id, ...commandJobs[id]!.report! }] : []));
  const isActive = streaming || hasLiveBrowser || commandRunning;

  useEffect(() => {
    if (!isActive) return;
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isActive]);

  const rows = useMemo(() => buildActivityRows(progress, actionEvents, { thinking: ui.thought }), [progress, actionEvents, ui.thought]);
  const items = useMemo(() => groupActivityRows(rows), [rows]);
  // The "Working / Worked for" block is always shown once a reply has any progress, and for the whole time it
  // is streaming. It is never filtered by step wording, so it cannot vanish and reappear mid-reply.
  const plan = latestPlanFromEvents(actionEvents);
  if (!isActive && rows.length === 0 && plan.length === 0 && browserJobIds.length === 0) return null;

  const doneItems = plan.filter((item) => item.status === "done").length;
  let outcome = timelineOutcome(rows, isActive);
  // Never claim "completed" while a live browser run or checklist item is still unfinished.
  if (hasLiveBrowser) outcome = "working";
  else if (commandRunning) outcome = "working";
  else if (hasFailedBrowser || commandFailed) outcome = "issues";
  else if (outcome === "completed" && latestRun?.status === "cancelled") outcome = "stopped";
  else if (outcome === "completed" && hasCancelledBrowser) outcome = "stopped";
  else if (outcome === "completed" && unfinishedPlanItems(plan).length > 0) outcome = "stopped";
  else if (outcome === "completed" && plan.some((item) => item.status === "skipped")) outcome = "issues";
  const current = isActive ? [...rows].reverse().find((row) => row.status === "running" && row.kind !== "thinking" && row.kind !== "note") : undefined;
  // The assistant's latest progress sentence stays visible while it works, even with the details closed.
  const said = isActive ? [...rows].reverse().find((row) => row.kind === "note") : undefined;
  // Keep details collapsed by default for normal replies, but open automatically when a browser run is live or needs attention.
  const open = override ?? (outcome === "issues" || hasLiveBrowser);
  const elapsed = formatTimelineDuration(timelineElapsedMs(rows, isActive, clock));
  const subagentRows = rows.filter((row) => row.kind === "subagent");
  const subAgentRunId = progress?.subAgentRunId;

  async function sendSubAgentControl(laneId: string, action: "steer" | "skip", instruction?: string) {
    if (!subAgentRunId || !sessionId || steerBusyId) return;
    const subAgentId = laneId.match(/(subagent-\d+)/)?.[1] ?? laneId;
    setSteerBusyId(laneId);
    try {
      const res = await authenticatedFetch("/api/sub-agents/steer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runId: subAgentRunId,
          sessionId,
          subAgentId,
          action,
          instruction: instruction?.trim() || undefined,
        }),
      });
      if (res.ok) {
        setLaneNotes((prev) => ({
          ...prev,
          [laneId]: action === "skip"
            ? { skipped: true, label: "Skip queued" }
            : { label: "Steer sent" },
        }));
        if (action === "steer") {
          setSteerDraft("");
          setSteeringLaneId(null);
        }
      }
    } finally {
      setSteerBusyId(null);
    }
  }
  const runningSubagents = subagentRows.filter((row) => row.status === "running").length;
  const doneSubagents = subagentRows.filter((row) => row.status === "done").length;
  const failedSubagents = subagentRows.filter((row) => row.status === "failed").length;

  return (
    <section
      aria-label={ui.title}
      aria-live="polite"
      data-outcome={outcome}
      className="mb-3 min-w-0"
    >
      <button
        type="button"
        onClick={() => setOverride(!open)}
        aria-expanded={open}
        aria-label={`${isActive ? ui.working : ui.workedFor} ${elapsed} — ${open ? ui.hideActivity : ui.showActivity}`}
        className="flex min-h-9 w-full items-start gap-2.5 py-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan"
      >
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-cyan">
          {isActive ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Clock3 className="h-4 w-4" aria-hidden="true" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
            <span className="min-w-0 break-words text-[14px] font-semibold leading-5 text-ink sm:text-[15px]">{isActive ? ui.working : ui.workedFor} {elapsed}{plan.length > 0 ? ` · ${doneItems}/${plan.length} ✓` : ""}</span>
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-medium text-cyan sm:text-xs">{open ? ui.hideActivity : ui.showActivity}<ChevronDown className={`h-3.5 w-3.5 transition-transform motion-reduce:transition-none sm:h-4 sm:w-4 ${open ? "rotate-180" : ""}`} aria-hidden="true" /></span>
          </span>
          {current && (
            <span className="mt-0.5 line-clamp-2 break-words text-xs leading-4 text-ink-faint sm:truncate">
              {current.kind === "subagent" ? `Sub-agent is running${current.target ? ` · ${current.target}` : ""}` : current.title}
            </span>
          )}
        </span>
      </button>

      {reports.map((report) => (
        <p key={report.id} className={`mt-1 whitespace-pre-line break-words pl-7 text-sm leading-6 ${report.problem ? "text-rose-200" : "text-ink"}`} data-command-report={report.problem ? "problem" : "ok"}>{report.summary}</p>
      ))}

      {said && !open && (
        <p className="mt-1 break-words pl-7 text-sm leading-5 text-ink-muted" data-progress-line="true">{said.title}</p>
      )}

      {plan.length > 0 && (streaming || open) && (
        <ul className="mt-2 space-y-1.5 pl-7" data-task-plan={plan.length}>
          {plan.map((item, index) => (
            <li key={`${index}-${item.title}`} className="flex min-w-0 items-start gap-2 text-sm leading-5" data-plan-status={item.status}>
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                {item.status === "done" ? (
                  <Check className="h-4 w-4 text-emerald-400" aria-label="done" />
                ) : item.status === "skipped" ? (
                  <SkipForward className="h-3.5 w-3.5 text-amber-300" aria-label="skipped" />
                ) : item.status === "in_progress" && streaming ? (
                  <Loader2 className="h-3.5 w-3.5 text-cyan motion-safe:animate-spin" aria-label="running" />
                ) : (
                  <span className="h-3 w-3 rounded-full border border-ink-faint" aria-label="not done" />
                )}
              </span>
              <span className={`min-w-0 flex-1 break-words ${item.status === "done" ? "text-ink-muted" : "text-ink"}`}>
                {item.title}
                {item.note ? <span className="block text-xs text-ink-faint">{item.note}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      )}

      {browserJobIds.length > 0 && (open || hasLiveBrowser) && (
        <div className="relative mt-2 space-y-3 pl-8" data-timeline-browser-section={browserJobIds.length}>
          <span aria-hidden="true" className="absolute bottom-2 left-[15px] top-1 w-px bg-edge/80" />
          {browserJobIds.map((jobId) => (
            <div key={jobId} className="relative min-w-0">
              <span aria-hidden="true" className={`absolute -left-[22px] top-3 h-3 w-3 rounded-full border-2 border-void ${browserFinishedStatuses.has(browserStatuses[jobId] ?? "") || browserDoneIds.has(jobId) ? (browserStatuses[jobId] === "failed" || browserStatuses[jobId] === "timed_out" ? "bg-rose-400" : "bg-emerald-400") : "bg-cyan shadow-[0_0_10px_rgba(34,211,238,0.9)] motion-safe:animate-pulse"}`} />
              <BrowserLiveView
                jobId={jobId}
                lang={lang}
                answered={browserDoneIds.has(jobId)}
                onStatusChange={handleBrowserStatus}
              />
            </div>
          ))}
        </div>
      )}

      {subagentRows.length > 0 && (
        <div
          className={`mt-2 space-y-2 pl-7 ${FADE_IN}`}
          aria-label="Parallel sub-agent worker lanes"
          data-subagent-lanes={subagentRows.length}
        >
          <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
            <span className="inline-flex items-center gap-1.5 font-medium text-ink">
              <Layers className="h-3.5 w-3.5 text-cyan" aria-hidden="true" />
              <span>
                {runningSubagents > 0
                  ? `Sub-agent is running · ${runningSubagents}/${subagentRows.length} active`
                  : failedSubagents > 0
                    ? `${doneSubagents}/${subagentRows.length} workers completed · ${failedSubagents} failed`
                    : `${doneSubagents}/${subagentRows.length} parallel workers completed`}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setOverride(!open)}
              className="text-[11px] font-medium text-cyan/90 transition hover:text-cyan focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan"
            >
              {open ? ui.hideDetails : ui.openDetails}
            </button>
          </div>
          <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${Math.min(5, Math.max(1, subagentRows.length))}, minmax(0, 1fr))` }}>
            {subagentRows.slice(0, 5).map((lane) => {
              const laneRunning = lane.status === "running" && streaming;
              const laneDone = lane.status === "done";
              const laneFailed = lane.status === "failed";
              return (
                <div
                  key={`bar-${lane.id}`}
                  title={lane.target || lane.title}
                  className="relative h-1.5 overflow-hidden rounded-full bg-edge/70"
                >
                  <div
                    className={`h-full w-full rounded-full transition-colors duration-300 ${
                      laneDone
                        ? "bg-emerald-400"
                        : laneFailed
                          ? "bg-rose-400"
                          : laneRunning
                            ? "bg-cyan/35"
                            : "bg-ink-faint/35"
                    }`}
                  />
                  {laneRunning && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-0 left-0 w-1/2 rounded-full bg-gradient-to-r from-transparent via-cyan to-transparent motion-safe:animate-[kvx-lane-shimmer_1.35s_ease-in-out_infinite] motion-reduce:hidden"
                    />
                  )}
                </div>
              );
            })}
          </div>
          <ul className="space-y-1">
            {subagentRows.slice(0, 5).map((lane) => {
              const laneRunning = lane.status === "running" && streaming;
              const laneDone = lane.status === "done";
              const laneFailed = lane.status === "failed";
              const laneElapsed =
                lane.endedAt !== undefined
                  ? formatTimelineDuration(Math.max(0, lane.endedAt - lane.startedAt))
                  : laneRunning
                    ? formatTimelineDuration(Math.max(0, clock - lane.startedAt))
                    : null;
              const laneNote = laneNotes[lane.id];
              const canControl = laneRunning && Boolean(subAgentRunId) && Boolean(sessionId) && !laneNote?.skipped;
              const isSteeringThis = steeringLaneId === lane.id;
              return (
                <li
                  key={`lane-${lane.id}`}
                  className={`rounded-lg px-2 py-1 text-xs transition-colors ${
                    laneRunning
                      ? "bg-cyan/[0.06] text-ink"
                      : laneFailed
                        ? "bg-rose-500/[0.06] text-rose-200"
                        : "bg-panel/45 text-ink-muted"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {laneRunning ? (
                      <Loader2 className="h-3 w-3 shrink-0 text-cyan motion-safe:animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    ) : laneDone ? (
                      <Check className="h-3 w-3 shrink-0 text-emerald-400" aria-hidden="true" />
                    ) : laneFailed ? (
                      <AlertCircle className="h-3 w-3 shrink-0 text-rose-400" aria-hidden="true" />
                    ) : (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-ink-faint/50" aria-hidden="true" />
                    )}
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {lane.target || lane.title}
                    </span>
                    {laneNote?.label && (
                      <span className="shrink-0 rounded border border-cyan/25 bg-cyan/10 px-1.5 py-0.5 text-[10px] text-cyan">
                        {laneNote.label}
                      </span>
                    )}
                    {canControl && (
                      <span className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSteeringLaneId((cur) => (cur === lane.id ? null : lane.id))}
                          disabled={steerBusyId === lane.id}
                          title="Steer worker mid-flight"
                          className="inline-flex items-center gap-1 rounded border border-cyan/30 bg-cyan/10 px-1.5 py-0.5 text-[10px] font-medium text-cyan transition hover:bg-cyan/20 disabled:opacity-50"
                        >
                          <SlidersHorizontal className="h-2.5 w-2.5" /> Steer
                        </button>
                        <button
                          type="button"
                          onClick={() => void sendSubAgentControl(lane.id, "skip")}
                          disabled={steerBusyId === lane.id}
                          title="Skip this worker slice"
                          className="inline-flex items-center gap-1 rounded border border-edge px-1.5 py-0.5 text-[10px] text-ink-muted transition hover:border-rose-400/40 hover:text-rose-300 disabled:opacity-50"
                        >
                          <SkipForward className="h-2.5 w-2.5" /> Skip
                        </button>
                      </span>
                    )}
                    <span className="shrink-0 text-[11px] tabular-nums text-ink-faint">
                      {laneElapsed ?? (laneDone ? "Done" : laneFailed ? "Failed" : "Queued")}
                    </span>
                  </div>
                  {isSteeringThis && canControl && (
                    <form
                      className="mt-1.5 flex items-center gap-1.5 pl-5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (steerDraft.trim()) void sendSubAgentControl(lane.id, "steer", steerDraft);
                      }}
                    >
                      <input
                        value={steerDraft}
                        onChange={(e) => setSteerDraft(e.target.value.slice(0, 500))}
                        placeholder="Redirect this worker (e.g. skip UI tests, check auth.ts)"
                        className="min-w-0 flex-1 rounded-md border border-cyan/30 bg-void/80 px-2 py-1 text-[11px] text-ink outline-none focus:border-cyan"
                        autoFocus
                      />
                      <button
                        type="submit"
                        disabled={!steerDraft.trim() || steerBusyId === lane.id}
                        className="inline-flex items-center gap-1 rounded-md bg-cyan px-2 py-1 text-[10px] font-semibold text-void disabled:opacity-50"
                      >
                        <Send className="h-2.5 w-2.5" /> Send
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}


      {open && (
        <ol className="relative mt-3 space-y-3 pl-8">
          <span aria-hidden="true" className="absolute bottom-4 left-[15px] top-3 w-px bg-edge/80" />
          {items.map((item, index) => {
            const key = item.type === "group" ? `g-${item.rows[0].id}` : item.row.id;
            const running = item.type === "group" ? item.rows.some((row) => row.status === "running") : item.row.status === "running";
            return (
              <li key={`${key}-${index}`} className="relative min-w-0">
                <span aria-hidden="true" className={`absolute -left-[22px] top-5 h-3 w-3 rounded-full border-2 border-void ${running && streaming ? "bg-cyan shadow-[0_0_10px_rgba(34,211,238,0.9)] motion-safe:animate-pulse" : item.type === "note" ? "bg-sky-400" : "bg-violet-400"}`} />
                {item.type === "note" ? (
                  <div className={`flex min-w-0 items-start gap-2 py-1 ${FADE_IN}`} data-kind={item.row.kind}>
                    {(() => { const Icon = KIND_ICON[item.row.kind === "thinking" ? "thinking" : "note"]; return <Icon className="mt-1 h-4 w-4 shrink-0 text-sky-300" aria-hidden="true" />; })()}
                    <p className="min-w-0 flex-1 whitespace-pre-line break-words text-sm leading-6 text-ink">{item.row.kind === "thinking" ? item.row.result : item.row.title}</p>
                  </div>
                ) : item.type === "step" ? (
                  <div className={`flex min-w-0 items-center gap-2 px-1 py-1.5 text-xs ${item.row.kind === "subagent" && item.row.status === "running" && streaming ? "text-ink font-medium" : "text-ink-muted"} ${FADE_IN}`} data-kind={item.row.kind} data-status={item.row.status}>
                    <StatusMark status={item.row.status} streaming={streaming} />
                    <span className="min-w-0 flex-1 break-words">
                      <span className={item.row.kind === "subagent" && item.row.status === "running" && streaming ? "font-semibold text-cyan" : ""}>{item.row.title}</span>
                      {item.row.target ? <span className="text-ink-muted">{` · ${item.row.target}`}</span> : null}
                    </span>
                  </div>
                ) : (
                  <TimelineGroup kind={item.kind} rows={item.rows} lang={lang} streaming={streaming} clock={clock} />
                )}
              </li>
            );
          })}
          {outcome !== "working" && (
            <li className="relative min-w-0" data-outcome-row={outcome}>
              <span aria-hidden="true" className={`absolute -left-[24px] top-3 flex h-4 w-4 items-center justify-center rounded-full border-2 border-void ${outcome === "completed" ? "bg-emerald-400" : outcome === "issues" ? "bg-rose-400" : "bg-amber-400"}`} />
              <div className={`flex min-h-9 min-w-0 items-center gap-2 py-1 text-sm ${outcome === "completed" ? "text-emerald-300" : outcome === "issues" ? "text-rose-300" : "text-amber-300"} ${FADE_IN}`}>
                {outcome === "completed" ? <Check className="h-5 w-5 shrink-0" aria-hidden="true" /> : <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />}
                <span className="min-w-0 flex-1 text-sm font-semibold">{outcome === "completed" ? ui.taskCompleted : outcome === "issues" ? ui.taskIssues : ui.taskStopped}</span>
                <span className="shrink-0 text-xs font-medium">{outcome === "completed" ? ui.success : outcome === "issues" ? ui.needsAttention : ui.stoppedBadge}</span>
              </div>
            </li>
          )}
        </ol>
      )}
    </section>
  );
}
