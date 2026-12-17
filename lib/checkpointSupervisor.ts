// KYVORIX AI — Autonomous pre-timeout checkpoint & seamless auto-resume contract.
// Deliberately avoids "server-only" and "@/" imports so verification scripts can run it directly under Node.

export const VERCEL_MAX_DURATION_SECONDS = 300;
/** Soft checkpoint deadline (285s): reserves 15s before Vercel's 300s ceiling for AI summarization & persistence. */
export const CHECKPOINT_SOFT_DEADLINE_MS = 285_000;
/** Reserve window kept at the end of each 300s invocation for generating and saving the checkpoint. */
export const CHECKPOINT_RESERVE_MS = 15_000;
/** Silent cooldown between finishing a checkpointed invocation and opening the next 300s invocation. */
export const CHECKPOINT_RESUME_COOLDOWN_MS = 1_800;
/** Maximum automatic checkpoint-resume cycles allowed per single task (~50 minutes across 10 x 300s windows). */
export const MAX_CHECKPOINT_RESUME_CYCLES = 10;

export const CHECKPOINT_RESUME_MARKER_PREFIX = "[KYVORIX:CHECKPOINT_RESUME:";
export const CHECKPOINT_RESUME_MARKER_SUFFIX = "]";

export type CheckpointTaskType = "chat" | "coder" | "mission";

export interface ExecutionCheckpoint {
  schemaVersion: 1;
  checkpointId: string;
  taskType: CheckpointTaskType;
  cycle: number;
  maxCycles: number;
  goalSummary: string;
  completedWork: string;
  pendingSteps: string[];
  partialOutputTail: string;
  progressHash: string;
  usedTools?: string[];
  createdAt: string;
  expiresAt: string;
}

export interface CheckpointResumeSignal {
  checkpointId: string;
  cycle: number;
  progressHash?: string;
  fallbackToken?: string;
}

const MARKER_REGEX = /\[KYVORIX:CHECKPOINT_RESUME:([A-Za-z0-9_-]+)\]/g;

export function encodeCheckpointSignal(signal: CheckpointResumeSignal): string {
  const payload = JSON.stringify({
    checkpointId: signal.checkpointId,
    cycle: signal.cycle,
    ...(signal.progressHash ? { progressHash: signal.progressHash } : {}),
    ...(signal.fallbackToken ? { fallbackToken: signal.fallbackToken } : {}),
  });
  // Browser- and Node-safe base64url encoding without relying on Node-only Buffer globally.
  const bytes = new TextEncoder().encode(payload);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const maybeBuffer = (globalThis as { Buffer?: { from(data: Uint8Array): { toString(enc: string): string } } }).Buffer;
  const base64 = typeof btoa === "function"
    ? btoa(binary)
    : maybeBuffer
      ? maybeBuffer.from(bytes).toString("base64")
      : "";
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function decodeCheckpointSignal(encoded: string): CheckpointResumeSignal | null {
  if (!encoded || !/^[A-Za-z0-9_-]{8,16384}$/.test(encoded)) return null;
  try {
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const maybeBuffer = (globalThis as { Buffer?: { from(data: string, enc: string): { toString(enc: string): string } } }).Buffer;
    const jsonText = typeof atob === "function"
      ? new TextDecoder().decode(Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0)))
      : maybeBuffer
        ? maybeBuffer.from(padded, "base64").toString("utf-8")
        : "";
    const parsed = JSON.parse(jsonText) as Partial<CheckpointResumeSignal>;
    if (
      typeof parsed.checkpointId !== "string" ||
      !/^[a-zA-Z0-9_-]{4,80}$/.test(parsed.checkpointId) ||
      typeof parsed.cycle !== "number" ||
      !Number.isInteger(parsed.cycle) ||
      parsed.cycle < 1
    ) {
      return null;
    }
    return {
      checkpointId: parsed.checkpointId,
      cycle: parsed.cycle,
      ...(typeof parsed.progressHash === "string" ? { progressHash: parsed.progressHash } : {}),
      ...(typeof parsed.fallbackToken === "string" ? { fallbackToken: parsed.fallbackToken } : {}),
    };
  } catch {
    return null;
  }
}

export function createCheckpointResumeMarker(signal: CheckpointResumeSignal): string {
  return `${CHECKPOINT_RESUME_MARKER_PREFIX}${encodeCheckpointSignal(signal)}${CHECKPOINT_RESUME_MARKER_SUFFIX}`;
}

export function consumeCheckpointResumeMarkers(text: string): {
  content: string;
  resume: CheckpointResumeSignal | null;
} {
  let resume: CheckpointResumeSignal | null = null;
  const content = text.replace(MARKER_REGEX, (_full, encoded: string) => {
    const parsed = decodeCheckpointSignal(encoded);
    if (parsed) resume = parsed;
    return "";
  });
  return { content, resume };
}

export function consumeStreamingCheckpointResumeMarkers(text: string): {
  content: string;
  pending: string;
  resume: CheckpointResumeSignal | null;
} {
  const consumed = consumeCheckpointResumeMarkers(text);
  const openIndex = consumed.content.lastIndexOf("[");
  if (openIndex >= 0) {
    const tail = consumed.content.slice(openIndex);
    if (
      CHECKPOINT_RESUME_MARKER_PREFIX.startsWith(tail) ||
      (tail.startsWith(CHECKPOINT_RESUME_MARKER_PREFIX) && !tail.includes(CHECKPOINT_RESUME_MARKER_SUFFIX))
    ) {
      return {
        content: consumed.content.slice(0, openIndex),
        pending: tail,
        resume: consumed.resume,
      };
    }
  }
  return { content: consumed.content, pending: "", resume: consumed.resume };
}

export function computeProgressHash(
  completedWork: string,
  partialOutputTail: string,
  pendingSteps: string[]
): string {
  const input = `${completedWork.trim()}\n::\n${partialOutputTail.trim()}\n::\n${pendingSteps.join("|")}`;
  // Deterministic 64-bit FNV-1a pair so it runs identically in Node and Edge/Browser.
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function remainingBeforeSoftDeadline(
  startedAt: number,
  softBudgetMs = CHECKPOINT_SOFT_DEADLINE_MS,
  now = Date.now()
): number {
  return Math.max(0, softBudgetMs - (now - startedAt));
}

export function isCheckpointBudgetExceeded(
  startedAt: number,
  softBudgetMs = CHECKPOINT_SOFT_DEADLINE_MS,
  now = Date.now()
): boolean {
  return now - startedAt >= softBudgetMs;
}

export function canResumeCheckpointCycle(
  cycle: number,
  previousHash?: string,
  nextHash?: string
): boolean {
  if (!Number.isInteger(cycle) || cycle < 1 || cycle >= MAX_CHECKPOINT_RESUME_CYCLES) {
    return false;
  }
  if (previousHash && nextHash && previousHash === nextHash) {
    return false;
  }
  return true;
}
