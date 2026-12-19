// KYVORIX AI — live progress steps ("Summary" timeline shown inside a chat reply).
//
// This module is shared by the server (which reports what it is really doing)
// and the browser (which renders it). It must stay free of server-only imports
// and of "@/" aliases so it can be compiled and tested standalone.
//
// Every step describes work the application actually performed. Nothing here is
// written by a model, so a step can never claim something that did not happen.

export type ProgressLanguage = "si" | "en";
export type ProgressStepStatus = "running" | "done" | "failed" | "waiting";
export type BackgroundExecutionStatus = "running" | "completed" | "failed" | "stopped" | "quota_paused";
export type QuotaPauseMode = "coder" | "low" | "medium" | "max" | "rate";
export interface QuotaPauseInfo {
  resetAt: string | null;
  mode?: QuotaPauseMode;
  checkpointId?: string;
  cycle?: number;
  progressHash?: string;
  hasPartialOutput?: boolean;
}
export type ProgressStepKey =
  | "send"
  | "plan"
  | "read"
  | "continue"
  | "research"
  | "links"
  | "images"
  | "preview"
  | "github"
  | "context"
  | "wikipedia"
  | "news"
  | "tools"
  | "tool"
  | "subagent"
  | "connect"
  | "answer";

export interface ProgressStep {
  id: string;
  key: ProgressStepKey;
  /** Already localized for `lang`. */
  label: string;
  /** Tool name for "tool" steps, so the label can be rebuilt in another language. */
  arg?: string;
  detail?: string;
  status: ProgressStepStatus;
  startedAt: number;
  endedAt?: number;
}

import type { ActionEvent } from "./actionEngine";
import { latestActionEvents, sanitizeActionEvents } from "./toolCallDisplay";

export interface ProgressSnapshot {
  lang: ProgressLanguage;
  /** The complete, ordered list of visible steps for one request. */
  steps: ProgressStep[];
  /** One short sentence the model wrote about the task it is starting (stored form only). */
  headline?: string;
  /** Brief user-facing approach summary; never private chain-of-thought. */
  thoughtSummary?: string;
  /** Latest state of each tool call, so tool cards survive a chat reload (validated on every read). */
  toolEvents?: ActionEvent[];
  /** Server-managed background execution status so replies survive browser disconnects and reloads. */
  backgroundStatus?: BackgroundExecutionStatus;
  /** Live parallel sub-agent run identifier used for mid-flight worker steering. */
  subAgentRunId?: string;
  quotaPause?: QuotaPauseInfo;
}

/** Per-message progress held in browser state (steps from every request of the reply). */
export interface MessageProgress {
  lang: ProgressLanguage;
  steps: ProgressStep[];
  /** One short sentence the model wrote about the task it is starting. */
  headline?: string;
  /** Brief user-facing approach summary; never private chain-of-thought. */
  thoughtSummary?: string;
  backgroundStatus?: BackgroundExecutionStatus;
  subAgentRunId?: string;
  quotaPause?: QuotaPauseInfo;
}

const FIXED_LABELS: Record<Exclude<ProgressStepKey, "tool">, Record<ProgressLanguage, string>> = {
  send: { en: "Sending your request", si: "ඔබේ ඉල්ලීම යවමින්" },
  plan: { en: "Planning the task", si: "කාර්යය සැලසුම් කරමින්" },
  read: { en: "Reading your message", si: "ඔබේ පණිවිඩය කියවමින්" },
  continue: { en: "Continuing from where it stopped", si: "නතර වූ තැනින් දිගටම කරමින්" },
  research: { en: "Researching the web", si: "වෙබ් එකේ පර්යේෂණය කරමින්" },
  links: { en: "Opening the links you shared", si: "ඔබ දුන් ලින්ක් විවෘත කරමින්" },
  images: { en: "Looking at your image", si: "ඔබේ රූපය විශ්ලේෂණය කරමින්" },
  preview: { en: "Capturing a preview of the page", si: "පිටුවේ පෙනුම ගනිමින්" },
  github: { en: "Reading your GitHub repository", si: "ඔබේ GitHub repository එක කියවමින්" },
  context: { en: "Loading your preferences and notes", si: "ඔබේ මතකය සහ සටහන් ගනිමින්" },
  wikipedia: { en: "Searching Wikipedia", si: "Wikipedia සොයමින්" },
  news: { en: "Preparing today's news", si: "අද පුවත් සූදානම් කරමින්" },
  tools: { en: "Checking which tools are needed", si: "අවශ්‍ය මෙවලම් පරීක්ෂා කරමින්" },
  subagent: { en: "Sub-agent is running", si: "Sub-agent is running" },
  connect: { en: "Connecting to the model", si: "මොඩල් එකට සම්බන්ධ වෙමින්" },
  answer: { en: "Writing the answer", si: "පිළිතුර ලියමින්" },
};

export function progressLabel(key: ProgressStepKey, lang: ProgressLanguage, arg?: string): string {
  if (key === "tool") {
    const name = (arg ?? "").trim() || "tool";
    return lang === "si" ? `${name} ක්‍රියාත්මක කරමින්` : `Running ${name}`;
  }
  return FIXED_LABELS[key][lang];
}

/** Language of the step labels: an explicit preference wins, otherwise the user's own script. */
export function detectProgressLanguage(text: string, preference?: string | null): ProgressLanguage {
  if (preference === "sinhala") return "si";
  if (preference === "english") return "en";
  return /[\u0D80-\u0DFF]/.test(text) ? "si" : "en";
}

export const PROGRESS_UI_TEXT: Record<
  ProgressLanguage,
  {
    title: string;
    close: string;
    working: string;
    stopped: string;
    failed: string;
    waiting: string;
    thought: string;
    stepFailed: string;
    stepWaiting: string;
    stepsDone: (count: number, seconds: number | null) => string;
    open: string;
    filterAll: string;
    filterCommands: string;
    filterIssues: string;
    emptyFilter: string;
    details: string;
    hideDetails: string;
    target: string;
    result: string;
    verified: string;
    unverified: string;
    liveOutput: string;
    runnerLogs: string;
    cancelRun: string;
    copy: string;
    copied: string;
    running: string;
    screenshots: string;
    mobileView: string;
    desktopView: string;
    tabletView: string;
    closePicture: string;
    pictureFailed: string;
    workedFor: string;
    workingFor: string;
    hideActivity: string;
    showActivity: string;
    taskCompleted: string;
    taskIssues: string;
    taskStopped: string;
    success: string;
    needsAttention: string;
    stoppedBadge: string;
    openDetails: string;
  }
> = {
  en: {
    title: "Summary",
    close: "Close summary",
    working: "Working on it…",
    stopped: "Stopped",
    failed: "Something needs attention",
    waiting: "Waiting for your approval or connection",
    thought: "Thought",
    stepFailed: "Failed",
    stepWaiting: "Waiting",
    stepsDone: (count, seconds) => `${count} ${count === 1 ? "step" : "steps"}${seconds !== null ? ` · ${seconds}s` : ""}`,
    open: "Show the steps",
    filterAll: "All",
    filterCommands: "Commands",
    filterIssues: "Issues",
    emptyFilter: "Nothing here yet.",
    details: "Show details",
    hideDetails: "Hide details",
    target: "Worked on",
    result: "Result",
    verified: "Result checked",
    unverified: "Not verified",
    liveOutput: "Live output",
    runnerLogs: "Runner logs on GitHub",
    cancelRun: "Cancel run",
    copy: "Copy output",
    copied: "Copied",
    running: "running",
    screenshots: "Screenshots",
    mobileView: "Mobile",
    desktopView: "Desktop",
    tabletView: "Tablet",
    closePicture: "Close picture",
    pictureFailed: "Picture unavailable",
    workedFor: "Worked for",
    workingFor: "Working for",
    hideActivity: "Hide activity",
    showActivity: "Show activity",
    taskCompleted: "Task completed",
    taskIssues: "Finished with issues",
    taskStopped: "Stopped before finishing",
    success: "Success",
    needsAttention: "Needs attention",
    stoppedBadge: "Stopped",
    openDetails: "Show details",
  },
  si: {
    title: "සාරාංශය",
    close: "සාරාංශය වසන්න",
    working: "වැඩේ කරමින්…",
    stopped: "නතර කළා",
    failed: "අවධානය අවශ්‍ය දෙයක් තියෙනවා",
    waiting: "ඔබේ අනුමැතිය හෝ සම්බන්ධතාව බලාපොරොත්තුවෙන්",
    thought: "සිතීමේ සාරාංශය",
    stepFailed: "අසාර්ථකයි",
    stepWaiting: "බලාපොරොත්තුවෙන්",
    stepsDone: (count, seconds) => `පියවර ${count}ක්${seconds !== null ? ` · තත්පර ${seconds}` : ""}`,
    open: "පියවර බලන්න",
    filterAll: "සියල්ල",
    filterCommands: "විධාන",
    filterIssues: "ගැටලු",
    emptyFilter: "තාම මුකුත් නැහැ.",
    details: "විස්තර බලන්න",
    hideDetails: "විස්තර සඟවන්න",
    target: "වැඩ කළ දේ",
    result: "ප්‍රතිඵලය",
    verified: "ප්‍රතිඵලය පරීක්ෂා කළා",
    unverified: "තහවුරු කර නැහැ",
    liveOutput: "සජීවී ප්‍රතිදානය",
    runnerLogs: "GitHub හි runner logs",
    cancelRun: "ධාවනය නවත්වන්න",
    copy: "ප්‍රතිදානය පිටපත් කරන්න",
    copied: "පිටපත් කළා",
    running: "ධාවනය වෙමින්",
    screenshots: "Screenshots",
    mobileView: "Mobile",
    desktopView: "Desktop",
    tabletView: "Tablet",
    closePicture: "පින්තූරය වසන්න",
    pictureFailed: "පින්තූරය නැහැ",
    workedFor: "වැඩ කළ කාලය",
    workingFor: "වැඩ කරමින්",
    hideActivity: "Activity සඟවන්න",
    showActivity: "Activity පෙන්වන්න",
    taskCompleted: "වැඩේ අවසන්",
    taskIssues: "ගැටලු සහිතව අවසන්",
    taskStopped: "අවසන් වීමට පෙර නතර විය",
    success: "සාර්ථකයි",
    needsAttention: "අවධානය අවශ්‍යයි",
    stoppedBadge: "නතර විය",
    openDetails: "විස්තර පෙන්වන්න",
  },
};

// ---------------------------------------------------------------------------
// Stream markers
// ---------------------------------------------------------------------------

export const PROGRESS_MARKER_OPEN = "<kyvorix-progress>";
export const PROGRESS_MARKER_CLOSE = "</kyvorix-progress>";

const MAX_STEPS = 48;
const MAX_HEADLINE_CHARS = 140;
const STATUSES = new Set<string>(["running", "done", "failed", "waiting"]);
const BACKGROUND_STATUSES = new Set<BackgroundExecutionStatus>(["running", "completed", "failed", "stopped", "quota_paused"]);
const QUOTA_PAUSE_MODES = new Set<QuotaPauseMode>(["coder", "low", "medium", "max", "rate"]);
function cleanQuotaPause(raw: unknown): QuotaPauseInfo | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  if (obj.resetAt !== null && typeof obj.resetAt !== "string") return undefined;
  const parsedDate = typeof obj.resetAt === "string" ? Date.parse(obj.resetAt) : null;
  if (parsedDate !== null && !Number.isFinite(parsedDate)) return undefined;
  const mode = typeof obj.mode === "string" && QUOTA_PAUSE_MODES.has(obj.mode as QuotaPauseMode) ? (obj.mode as QuotaPauseMode) : undefined;
  const checkpointId = typeof obj.checkpointId === "string" && /^[a-zA-Z0-9_-]{4,80}$/.test(obj.checkpointId) ? obj.checkpointId : undefined;
  const cycle = typeof obj.cycle === "number" && Number.isInteger(obj.cycle) && obj.cycle >= 0 && obj.cycle <= 20 ? obj.cycle : undefined;
  const progressHash = typeof obj.progressHash === "string" && /^[a-zA-Z0-9_-]{4,120}$/.test(obj.progressHash) ? obj.progressHash : undefined;
  const hasPartialOutput = typeof obj.hasPartialOutput === "boolean" ? obj.hasPartialOutput : undefined;
  return {
    resetAt: parsedDate === null ? null : new Date(parsedDate).toISOString(),
    ...(mode ? { mode } : {}),
    ...(checkpointId ? { checkpointId } : {}),
    ...(cycle !== undefined ? { cycle } : {}),
    ...(progressHash ? { progressHash } : {}),
    ...(hasPartialOutput !== undefined ? { hasPartialOutput } : {}),
  };
}
const KEYS = new Set<string>([
  "send", "plan", "read", "continue", "research", "links", "images", "preview", "github",
  "context", "wikipedia", "news", "tools", "tool", "subagent", "connect", "answer",
]);

export function createProgressMarker(snapshot: ProgressSnapshot): string {
  // "<" is escaped so step text can never be mistaken for another marker.
  const json = JSON.stringify({
    lang: snapshot.lang,
    steps: snapshot.steps.slice(0, MAX_STEPS),
    ...(snapshot.headline ? { headline: snapshot.headline } : {}),
    ...(snapshot.thoughtSummary ? { thoughtSummary: snapshot.thoughtSummary } : {}),
    ...(snapshot.toolEvents?.length ? { toolEvents: snapshot.toolEvents.slice(-30) } : {}),
    ...(snapshot.backgroundStatus ? { backgroundStatus: snapshot.backgroundStatus } : {}),
    ...(snapshot.subAgentRunId ? { subAgentRunId: snapshot.subAgentRunId } : {}),
    ...(snapshot.quotaPause ? { quotaPause: snapshot.quotaPause } : {}),
  }).replace(/</g, "\\u003c");
  return `${PROGRESS_MARKER_OPEN}${json}${PROGRESS_MARKER_CLOSE}`;
}

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
  return cleaned || undefined;
}

export function parseProgressSnapshot(raw: unknown): ProgressSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as { lang?: unknown; steps?: unknown; headline?: unknown; thoughtSummary?: unknown; toolEvents?: unknown; backgroundStatus?: unknown; subAgentRunId?: unknown; quotaPause?: unknown };
  const lang: ProgressLanguage = candidate.lang === "si" ? "si" : "en";
  if (!Array.isArray(candidate.steps)) return null;
  const steps: ProgressStep[] = [];
  for (const item of candidate.steps.slice(0, MAX_STEPS)) {
    if (!item || typeof item !== "object") continue;
    const step = item as Record<string, unknown>;
    const id = cleanText(step.id, 80);
    const label = cleanText(step.label, 200);
    if (!id || !label) continue;
    if (typeof step.key !== "string" || !KEYS.has(step.key)) continue;
    if (typeof step.status !== "string" || !STATUSES.has(step.status)) continue;
    if (typeof step.startedAt !== "number" || !Number.isFinite(step.startedAt)) continue;
    const endedAt = typeof step.endedAt === "number" && Number.isFinite(step.endedAt) ? step.endedAt : undefined;
    const detail = cleanText(step.detail, 160);
    const arg = cleanText(step.arg, 80);
    steps.push({
      id,
      key: step.key as ProgressStepKey,
      label,
      status: step.status as ProgressStepStatus,
      startedAt: step.startedAt,
      ...(endedAt !== undefined ? { endedAt } : {}),
      ...(arg ? { arg } : {}),
      ...(detail ? { detail } : {}),
    });
  }
  const headline = cleanHeadline(candidate.headline);
  const thoughtSummary = cleanThoughtSummary(candidate.thoughtSummary);
  const toolEvents = latestActionEvents(sanitizeActionEvents(candidate.toolEvents, 30)).slice(-30);
  const backgroundStatus = typeof candidate.backgroundStatus === "string" && BACKGROUND_STATUSES.has(candidate.backgroundStatus as BackgroundExecutionStatus)
    ? (candidate.backgroundStatus as BackgroundExecutionStatus)
    : undefined;
  const subAgentRunId = cleanText(candidate.subAgentRunId, 80);
  const quotaPause = cleanQuotaPause(candidate.quotaPause);
  return { lang, steps, ...(headline ? { headline } : {}), ...(thoughtSummary ? { thoughtSummary } : {}), ...(toolEvents.length ? { toolEvents } : {}), ...(backgroundStatus ? { backgroundStatus } : {}), ...(subAgentRunId ? { subAgentRunId } : {}), ...(quotaPause ? { quotaPause } : {}) };
}

/** A model-written task sentence, reduced to safe single-line plain text. */
export function cleanHeadline(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[<>`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_HEADLINE_CHARS)
    .trim();
  return cleaned.length >= 2 ? cleaned : undefined;
}

/** A short, plain-text explanation of the approach, not private reasoning. */
export function cleanThoughtSummary(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 360)
    .trim();
  return cleaned.length >= 8 ? cleaned : undefined;
}

/** Length of a trailing fragment that could still turn into the given opening tag. */
function partialOpenSuffixLength(text: string, openTag: string = PROGRESS_MARKER_OPEN): number {
  const max = Math.min(openTag.length - 1, text.length);
  for (let length = max; length > 0; length--) {
    if (openTag.startsWith(text.slice(text.length - length))) return length;
  }
  return 0;
}

/**
 * Removes one kind of marker from streamed text. Anything that might be the
 * beginning of a marker at the end of the chunk is returned as `pending` so the
 * caller can prepend it to the next chunk. Malformed markers are dropped and
 * never become visible message content.
 */
function consumeMarkers<T>(
  text: string,
  openTag: string,
  closeTag: string,
  parse: (raw: string) => T | null
): { content: string; items: T[]; pending: string } {
  const items: T[] = [];
  let working = text;
  let pending = "";

  const openIndex = working.lastIndexOf(openTag);
  if (openIndex >= 0 && working.indexOf(closeTag, openIndex) < 0) {
    pending = working.slice(openIndex);
    working = working.slice(0, openIndex);
  } else {
    const partial = partialOpenSuffixLength(working, openTag);
    if (partial > 0) {
      pending = working.slice(working.length - partial);
      working = working.slice(0, working.length - partial);
    }
  }

  let content = "";
  let cursor = 0;
  while (cursor < working.length) {
    const open = working.indexOf(openTag, cursor);
    if (open < 0) break;
    const close = working.indexOf(closeTag, open + openTag.length);
    if (close < 0) break;
    content += working.slice(cursor, open);
    const parsed = parse(working.slice(open + openTag.length, close));
    if (parsed !== null) items.push(parsed);
    cursor = close + closeTag.length;
  }
  content += working.slice(cursor);
  return { content, items, pending };
}

export function consumeProgressMarkers(text: string): {
  content: string;
  snapshots: ProgressSnapshot[];
  pending: string;
} {
  const result = consumeMarkers<ProgressSnapshot>(text, PROGRESS_MARKER_OPEN, PROGRESS_MARKER_CLOSE, (raw) => {
    try {
      return parseProgressSnapshot(JSON.parse(raw));
    } catch {
      return null;
    }
  });
  return { content: result.content, snapshots: result.items, pending: result.pending };
}

export const SUMMARY_MARKER_OPEN = "<kyvorix-summary>";
export const SUMMARY_MARKER_CLOSE = "</kyvorix-summary>";
export const THOUGHT_MARKER_OPEN = "<kyvorix-thought>";
export const THOUGHT_MARKER_CLOSE = "</kyvorix-thought>";

/**
 * Removes the model's one-sentence task summary from streamed text and returns
 * it separately, so it is shown in the Summary and never inside the reply.
 */
export function consumeSummaryMarkers(text: string): {
  content: string;
  headlines: string[];
  pending: string;
} {
  const result = consumeMarkers<string>(text, SUMMARY_MARKER_OPEN, SUMMARY_MARKER_CLOSE, (raw) => cleanHeadline(raw) ?? null);
  return { content: result.content, headlines: result.items, pending: result.pending };
}

/** Removes a safe, user-facing approach note from the answer stream. */
export function consumeThoughtMarkers(text: string): {
  content: string;
  thoughts: string[];
  pending: string;
} {
  const result = consumeMarkers<string>(text, THOUGHT_MARKER_OPEN, THOUGHT_MARKER_CLOSE, (raw) => cleanThoughtSummary(raw) ?? null);
  return { content: result.content, thoughts: result.items, pending: result.pending };
}

// ---------------------------------------------------------------------------
// Browser-side state helpers
// ---------------------------------------------------------------------------

/**
 * Replaces the steps that belong to one request (identified by `prefix`) with
 * the latest snapshot. Steps from other requests of the same reply (automatic
 * continuations) are kept in order.
 */
export function applyProgressSnapshot(
  previous: MessageProgress | undefined,
  snapshot: ProgressSnapshot,
  prefix: string
): MessageProgress {
  const kept = (previous?.steps ?? []).filter((step) => !step.id.startsWith(prefix));
  const incoming = snapshot.steps.map((step) => ({ ...step, id: `${prefix}${step.id}` }));
  const headline = previous?.headline ?? snapshot.headline;
  const thoughtSummary = previous?.thoughtSummary ?? snapshot.thoughtSummary;
  const subAgentRunId = snapshot.subAgentRunId ?? previous?.subAgentRunId;
  return { lang: snapshot.lang, steps: [...kept, ...incoming], ...(headline ? { headline } : {}), ...(thoughtSummary ? { thoughtSummary } : {}), ...(previous?.backgroundStatus ? { backgroundStatus: previous.backgroundStatus } : {}), ...(subAgentRunId ? { subAgentRunId } : {}), ...(previous?.quotaPause ? { quotaPause: previous.quotaPause } : {}) };
}

/** Adds a step, or replaces the step with the same id, keeping its position. */
export function upsertProgressStep(
  previous: MessageProgress | undefined,
  lang: ProgressLanguage,
  step: ProgressStep
): MessageProgress {
  const steps = previous?.steps ?? [];
  const index = steps.findIndex((existing) => existing.id === step.id);
  const next = index >= 0 ? steps.map((existing, i) => (i === index ? step : existing)) : [...steps, step];
  return { lang: previous?.lang ?? lang, steps: next, ...(previous?.headline ? { headline: previous.headline } : {}), ...(previous?.thoughtSummary ? { thoughtSummary: previous.thoughtSummary } : {}), ...(previous?.subAgentRunId ? { subAgentRunId: previous.subAgentRunId } : {}) };
}

export function removeProgressStep(previous: MessageProgress | undefined, id: string): MessageProgress | undefined {
  if (!previous) return undefined;
  const steps = previous.steps.filter((step) => step.id !== id);
  return steps.length > 0 || previous.headline || previous.thoughtSummary ? { ...previous, steps } : undefined;
}

/** Records the model's one-sentence summary of the task it is starting. */
export function setProgressHeadline(
  previous: MessageProgress | undefined,
  lang: ProgressLanguage,
  headline: string
): MessageProgress {
  const clean = cleanHeadline(headline);
  return { lang: previous?.lang ?? lang, steps: previous?.steps ?? [], ...(clean ? { headline: clean } : previous?.headline ? { headline: previous.headline } : {}), ...(previous?.thoughtSummary ? { thoughtSummary: previous.thoughtSummary } : {}), ...(previous?.subAgentRunId ? { subAgentRunId: previous.subAgentRunId } : {}) };
}

/** Records a short user-facing approach summary separately from the answer. */
export function setProgressThoughtSummary(
  previous: MessageProgress | undefined,
  lang: ProgressLanguage,
  thoughtSummary: string
): MessageProgress {
  const clean = cleanThoughtSummary(thoughtSummary);
  return {
    lang: previous?.lang ?? lang,
    steps: previous?.steps ?? [],
    ...(previous?.headline ? { headline: previous.headline } : {}),
    ...(clean ? { thoughtSummary: clean } : previous?.thoughtSummary ? { thoughtSummary: previous.thoughtSummary } : {}),
    ...(previous?.subAgentRunId ? { subAgentRunId: previous.subAgentRunId } : {}),
  };
}

/**
 * Maps a tool action phase to a step status. "queued" (planned) returns null:
 * a step only appears once work has actually started.
 */
export function progressStatusForPhase(phase: string): ProgressStepStatus | null {
  if (phase === "running" || phase === "verifying") return "running";
  if (phase === "succeeded") return "done";
  if (phase === "needs_approval" || phase === "needs_connection") return "waiting";
  if (phase === "failed" || phase === "cancelled") return "failed";
  return null;
}

/** The first step shown before the server has said anything. */
export function createLocalSendStep(prefix: string, lang: ProgressLanguage, now: number): ProgressStep {
  return { id: `${prefix}send`, key: "send", label: progressLabel("send", lang), status: "running", startedAt: now };
}

export function startProgress(previous: MessageProgress | undefined, prefix: string, lang: ProgressLanguage, now: number, reset: boolean): MessageProgress {
  const base = reset ? [] : (previous?.steps ?? []).filter((step) => !step.id.startsWith(prefix));
  const headline = reset ? undefined : previous?.headline;
  const thoughtSummary = reset ? undefined : previous?.thoughtSummary;
  return { lang, steps: [...base, createLocalSendStep(prefix, lang, now)], ...(headline ? { headline } : {}), ...(thoughtSummary ? { thoughtSummary } : {}) };
}

/**
 * Removes the local "sending" placeholder. Used when the request was rejected
 * before the server reported any real work (rate limit, invalid session, ...),
 * so a failed reply never claims it was "stopped" mid-way.
 */
export function withoutLocalSendStep(progress: MessageProgress | undefined): MessageProgress | undefined {
  if (!progress) return undefined;
  const steps = progress.steps.filter((step) => step.key !== "send");
  return steps.length > 0 || progress.headline || progress.thoughtSummary ? { ...progress, steps } : undefined;
}

export interface ProgressSummary {
  /** Text for the collapsed one-line view. */
  label: string;
  state: "running" | "done" | "failed" | "stopped" | "waiting";
  count: number;
  meta?: string;
}

/**
 * Collapsed-line summary. A step still "running" after streaming ended counts as
 * stopped/done. `labelLang` picks the language of the one-line text (the chat
 * shows it in English); it defaults to the language the steps were written in.
 */
export function summarizeProgress(
  progress: MessageProgress,
  streaming: boolean,
  labelLang: ProgressLanguage = progress.lang,
  now = Date.now()
): ProgressSummary {
  const steps = progress.steps;
  const ui = PROGRESS_UI_TEXT[labelLang];
  const labelFor = (step: ProgressStep) =>
    labelLang === progress.lang ? step.label : progressLabel(step.key, labelLang, step.arg);
  const failed = steps.some((step) => step.status === "failed");
  const waiting = steps.some((step) => step.status === "waiting");
  const headline = progress.headline;
  const startedAt = steps.length ? Math.min(...steps.map((step) => step.startedAt)) : 0;
  const endedAt = steps.length
    ? Math.max(...steps.map((step) => step.endedAt ?? (streaming ? now : step.startedAt)))
    : 0;
  const seconds = steps.length && endedAt > startedAt ? Math.max(1, Math.round((endedAt - startedAt) / 1000)) : null;
  const meta = steps.length ? ui.stepsDone(steps.length, seconds) : undefined;
  if (failed) return { label: headline ?? ui.failed, state: "failed", count: steps.length, ...(meta ? { meta } : {}) };
  if (streaming) {
    const runningSubagent = [...steps].reverse().find((step) => step.status === "running" && step.key === "subagent");
    if (runningSubagent) {
      const taskPart = runningSubagent.detail ? ` · ${runningSubagent.detail}` : "";
      return { label: `Sub-agent is running${taskPart}`, state: "running", count: steps.length, ...(meta ? { meta } : {}) };
    }
    const running = [...steps].reverse().find((step) => step.status === "running") ?? steps[steps.length - 1];
    return { label: headline ?? (running ? labelFor(running) : ui.working), state: "running", count: steps.length, ...(meta ? { meta } : {}) };
  }
  if (waiting) return { label: headline ?? ui.waiting, state: "waiting", count: steps.length, ...(meta ? { meta } : {}) };
  const stoppedMidway = steps.some((step) => step.status === "running");
  if (stoppedMidway) return { label: headline ?? ui.stopped, state: "stopped", count: steps.length, ...(meta ? { meta } : {}) };
  const fallback = headline ?? (steps.length ? ui.stepsDone(steps.length, seconds) : progress.thoughtSummary ? ui.thought : ui.working);
  return { label: fallback, state: "done", count: steps.length, ...(meta ? { meta } : {}) };
}
export function formatStepDuration(step: ProgressStep): string | null {
  if (step.endedAt === undefined) return null;
  const ms = step.endedAt - step.startedAt;
  if (ms < 1000) return null;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

export function formatElapsedDuration(startedAt: number, now = Date.now()): string | null {
  if (!Number.isFinite(startedAt) || !Number.isFinite(now) || now < startedAt) return null;
  return `${Math.floor((now - startedAt) / 1000)}s`;
}

const MAX_STORED_PROGRESS_CHARS = 12_000;

/**
 * Validates a Summary before it is stored with a chat message. Anything that is
 * not a well-formed, reasonably small timeline is dropped (the reply itself is
 * always saved either way).
 */
export function prepareProgressForStorage(raw: unknown): ProgressSnapshot | null {
  const snapshot = parseProgressSnapshot(raw);
  if (!snapshot || (snapshot.steps.length === 0 && !snapshot.headline && !snapshot.thoughtSummary && !snapshot.toolEvents?.length && !snapshot.backgroundStatus && !snapshot.quotaPause)) return null;
  let steps = snapshot.steps;
  const headline = snapshot.headline;
  const thoughtSummary = snapshot.thoughtSummary;
  const toolEvents = snapshot.toolEvents;
  const backgroundStatus = snapshot.backgroundStatus;
  const subAgentRunId = snapshot.subAgentRunId;
  const quotaPause = snapshot.quotaPause;
  let events = toolEvents;
  const build = () => ({ lang: snapshot.lang, steps, ...(headline ? { headline } : {}), ...(thoughtSummary ? { thoughtSummary } : {}), ...(events?.length ? { toolEvents: events } : {}), ...(backgroundStatus ? { backgroundStatus } : {}), ...(subAgentRunId ? { subAgentRunId } : {}), ...(quotaPause ? { quotaPause } : {}) });
  // Tool cards matter more than the oldest timeline steps: shrink the event list first (details, then oldest
  // events) so a long run never loses its cards on reload.
  if (events?.length && JSON.stringify(build()).length > MAX_STORED_PROGRESS_CHARS) {
    events = events.map((event) => ({ ...event, details: undefined }));
    while (events.length > 1 && JSON.stringify(build()).length > MAX_STORED_PROGRESS_CHARS) events = events.slice(1);
  }
  // Preserve the opening context and newest steps when an unusually long timeline must be bounded.
  while (steps.length > 1 && JSON.stringify(build()).length > MAX_STORED_PROGRESS_CHARS) {
    if (steps.length > 12) steps = [...steps.slice(0, 4), ...steps.slice(5)];
    else steps = steps.slice(1);
  }
  const result = build();
  return JSON.stringify(result).length <= MAX_STORED_PROGRESS_CHARS ? result : null;
}
