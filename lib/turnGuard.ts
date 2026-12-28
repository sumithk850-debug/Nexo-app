// KYVORIX AI — rules for keeping a chat turn alive when the browser goes away.
// Pure (no server or browser imports) so scripts/verify-turn-guard.ts runs the exact production code.

export const TURN_BEAT_MS = 3_000;
/** A browser that has been silent this long is treated as gone. */
export const TURN_STALE_MS = 15_000;
/** One watching request stays well inside the function time limit, then hands over to a new one. */
export const TURN_WATCH_MS = 240_000;
/** Browsers refuse keepalive bodies above 64 KiB. */
export const TURN_BEGIN_MAX_BYTES = 60_000;
export const TURN_RUN_HEADER = "x-kyvorix-turn-run";

export interface TurnLease {
  owner: "browser" | "server";
  beat: number;
  runId: string;
}

export function readLease(progress: unknown): TurnLease | null {
  const turn = (progress as { turn?: Partial<TurnLease> } | null | undefined)?.turn;
  if (!turn || (turn.owner !== "browser" && turn.owner !== "server")) return null;
  if (typeof turn.beat !== "number" || typeof turn.runId !== "string") return null;
  return { owner: turn.owner, beat: turn.beat, runId: turn.runId };
}

/** What the watcher should do with the stored reply placeholder. */
export function watcherAction(progress: unknown, now: number): "wait" | "take_over" | "exit" {
  const lease = readLease(progress);
  // No lease: the chat request owns the reply now, or it was stopped, finished or removed.
  if (!lease || lease.owner !== "browser") return "exit";
  return now - lease.beat > TURN_STALE_MS ? "take_over" : "wait";
}

export function leaseProgress(lang: "en" | "si", lease: TurnLease) {
  return { lang, steps: [], backgroundStatus: "running" as const, turn: lease };
}

export interface TurnMessage {
  role: "user" | "assistant";
  content: string;
}

export interface TurnBeginBody {
  history: TurnMessage[];
  imagesOmitted?: boolean;
  [key: string]: unknown;
}

const byteLength = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/** Drops the oldest history until the request fits a keepalive body. The newest message is always kept. */
export function fitTurnBody<T extends TurnBeginBody>(body: T, maxBytes = TURN_BEGIN_MAX_BYTES): { body: T; keepalive: boolean } {
  let history = body.history.slice(-12);
  let next = { ...body, history };
  while (history.length > 1 && byteLength(next) > maxBytes) {
    history = history.slice(1);
    next = { ...body, history };
  }
  return { body: next, keepalive: byteLength(next) <= maxBytes };
}
