// KYVORIX AI — browser side of the turn guard (see app/api/chat/turn/route.ts).
import { authenticatedFetch } from "@/lib/authFetch";
import { fitTurnBody, TURN_BEAT_MS, type TurnBeginBody } from "@/lib/turnGuard";

const OPEN_TURN_KEY = "kyvorix:openTurn";
const OPEN_TURN_TTL_MS = 60 * 60 * 1000;

export interface TurnHandle {
  chatId: string;
  userMessageId: string;
  assistantMessageId: string;
  newChat: boolean;
  /** True once the server holds the message and the reply placeholder. */
  saved: Promise<boolean>;
  cancel(): Promise<void>;
  stopBeating(): void;
}

export function beginTurn(
  input: TurnBeginBody & { chatId: string; userMessageId: string; assistantMessageId: string; newChat: boolean; sessionId: string; userId?: string; lang: string },
  headers: Record<string, string> = {}
): TurnHandle {
  const { body, keepalive } = fitTurnBody({ ...input, action: "begin" });
  const ids = {
    sessionId: input.sessionId,
    userId: input.userId,
    chatId: input.chatId,
    userMessageId: input.userMessageId,
    assistantMessageId: input.assistantMessageId,
    newChat: input.newChat,
    lang: input.lang,
  };
  const post = (payload: Record<string, unknown>, keep = true, extra: Record<string, string> = {}) =>
    authenticatedFetch("/api/chat/turn", {
      method: "POST",
      keepalive: keep,
      headers: { "Content-Type": "application/json", ...extra },
      body: JSON.stringify(payload),
    });

  let timer: ReturnType<typeof setInterval> | null = null;
  const stopBeating = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  // keepalive lets this request finish even if the page is closed the moment after sending.
  const saved = post(body, keepalive, headers)
    .then(async (res) => res.ok && (await res.json())?.saved === true)
    .catch(() => false);
  timer = setInterval(() => {
    void post({ ...ids, action: "beat" })
      .then(async (res) => { if (res.ok && (await res.json())?.active === false) stopBeating(); })
      .catch(() => {});
  }, TURN_BEAT_MS);
  try {
    window.localStorage.setItem(OPEN_TURN_KEY, JSON.stringify({ chatId: input.chatId, at: Date.now() }));
  } catch {
    // Storage can be unavailable; the chat is still in the history list.
  }

  return {
    chatId: input.chatId,
    userMessageId: input.userMessageId,
    assistantMessageId: input.assistantMessageId,
    newChat: input.newChat,
    saved,
    stopBeating,
    async cancel() {
      stopBeating();
      clearOpenTurn();
      if (await saved) await post({ ...ids, action: "cancel" }).catch(() => {});
    },
  };
}

export function clearOpenTurn(): void {
  try { window.localStorage.removeItem(OPEN_TURN_KEY); } catch { /* storage unavailable */ }
}

/** The chat that was still working when the page was closed, if that was recent. */
export function readOpenTurnChatId(): string | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(OPEN_TURN_KEY) ?? "null");
    return value && typeof value.chatId === "string" && Date.now() - value.at < OPEN_TURN_TTL_MS ? value.chatId : null;
  } catch {
    return null;
  }
}
