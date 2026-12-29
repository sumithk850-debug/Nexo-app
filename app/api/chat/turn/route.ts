// KYVORIX AI — makes a sent message survive a closed browser.
//
// begin  : stores the user message and the reply placeholder at once, then watches the browser's heartbeat.
// beat   : the browser is still working on this turn.
// cancel : the browser turned this message into something else (a card), so the two rows are removed.
// watch  : continues watching in a fresh request.
// run    : the browser went away before the chat request started, so the server produces the reply itself.
import { after, NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { isValidSessionId } from "@/lib/sessionValidation";
import { flushBackgroundAssistantMessage, isValidUuid } from "@/lib/backgroundChat.server";
import { claimTurnForChat, readTurnRow, swapLease } from "@/lib/turnGuard.server";
import { leaseProgress, readLease, TURN_BEAT_MS, TURN_RUN_HEADER, TURN_WATCH_MS, watcherAction, type TurnMessage } from "@/lib/turnGuard";
import { decideIntent } from "@/lib/intentRouter.server";
import { EPHEMERAL_TOKEN_REQUEST_HEADER, stripSecretTokens } from "@/lib/ephemeralTokens";
import { TASK_MAX_SEGMENTS } from "@/lib/taskContinuation";

export const runtime = "nodejs";
export const maxDuration = 300;

type Body = Record<string, any>;

const json = (payload: unknown, status = 200) =>
  Response.json(payload, { status, headers: { "Cache-Control": "no-store" } });

const FAILED_TEXT = {
  si: "⚠️ බ්‍රවුසරය වසා තිබූ නිසා පිළිතුර සම්පූර්ණ කළ නොහැකි විය. කරුණාකර Regenerate ඔබන්න.",
  en: "⚠️ The reply could not be completed after the browser was closed. Please press Regenerate.",
};

async function ownsChat(chatId: string, sessionId: string): Promise<boolean> {
  const { data } = await getSupabaseAdmin().from("chats").select("id").eq("id", chatId).eq("session_id", sessionId).maybeSingle();
  return Boolean(data);
}

function forwardedHeaders(req: NextRequest): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  // The caller's own credentials, so the continued turn has exactly the caller's rights and limits.
  for (const name of ["authorization", "cookie", EPHEMERAL_TOKEN_REQUEST_HEADER]) {
    const value = req.headers.get(name);
    if (value) headers[name] = value;
  }
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (bypass) headers["x-vercel-protection-bypass"] = bypass;
  return headers;
}

async function dispatch(req: NextRequest, body: Body): Promise<boolean> {
  try {
    const res = await fetch(new URL("/api/chat/turn", req.url), {
      method: "POST",
      headers: forwardedHeaders(req),
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    void res.body?.cancel().catch(() => {});
    return res.ok;
  } catch {
    return false;
  }
}

async function fail(body: Body, message?: string): Promise<void> {
  const lang = body.lang === "si" ? "si" : "en";
  await flushBackgroundAssistantMessage({
    chatId: body.chatId,
    sessionId: body.sessionId,
    messageId: body.assistantMessageId,
    content: message || FAILED_TEXT[lang],
    lang,
    backgroundStatus: "failed",
  });
}

async function watch(req: NextRequest, body: Body): Promise<void> {
  const until = Date.now() + TURN_WATCH_MS;
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, TURN_BEAT_MS));
    const row = await readTurnRow(body.chatId, body.assistantMessageId);
    if (!row) return;
    const action = watcherAction(row.progress, Date.now());
    if (action === "exit") return;
    if (action === "take_over") {
      const lease = readLease(row.progress)!;
      const lang = body.lang === "si" ? "si" : "en";
      const next = { owner: "server" as const, beat: Date.now(), runId: randomUUID() };
      if (await swapLease(body.chatId, body.assistantMessageId, lease, leaseProgress(lang, next))) {
        if (!(await dispatch(req, { ...body, action: "run", runId: next.runId }))) await fail(body);
        return;
      }
    }
  }
  // A turn is not watched for ever: about an hour of hand-overs.
  const hops = Number(body.hops) || 0;
  if (hops < 15) await dispatch(req, { ...body, action: "watch", hops: hops + 1 });
}

async function prepareTools(req: NextRequest, body: Body, query: string, history: TurnMessage[], domains: unknown): Promise<string | null> {
  let token: string | null = null;
  // Leaves enough of the function's time limit for the reply itself.
  const deadline = Date.now() + 150_000;
  for (let segment = 0; segment < TASK_MAX_SEGMENTS && deadline - Date.now() > 5_000; segment += 1) {
    const res = await fetch(new URL("/api/native-tools", req.url), {
      method: "POST",
      headers: forwardedHeaders(req),
      cache: "no-store",
      signal: AbortSignal.timeout(Math.min(130_000, deadline - Date.now())),
      body: JSON.stringify({
        userId: body.userId,
        sessionId: body.sessionId,
        isCoderMode: body.chat?.isCoderMode === true,
        modelId: body.chat?.isCoderMode === true ? "craft-v3" : body.chat?.modelId,
        coderModel: body.chat?.coderModel,
        query,
        messages: history.slice(-10),
        githubEnabled: body.chat?.githubEnabled !== false,
        intentDomains: domains,
        ...(segment > 0 ? { resumeToken: token } : {}),
      }),
    });
    if (!res.ok) return token;
    let more = false;
    const text = await res.text().catch(() => "");
    for (const frame of text.split("\n\n")) {
      try {
        const data = JSON.parse(frame.replace(/^data: /, "").trim());
        if (data.type === "result" && typeof data.token === "string") {
          token = data.token;
          more = data.continueTask === true;
        }
      } catch {
        // Keep-alive or partial frame.
      }
    }
    if (!more) break;
  }
  return token;
}

async function run(req: NextRequest, body: Body): Promise<void> {
  try {
    if (body.imagesOmitted) return await fail(body);
    const history: TurnMessage[] = (body.history as TurnMessage[]).map((m) => ({ role: m.role, content: stripSecretTokens(m.content) }));
    const latest = history[history.length - 1]?.content ?? "";
    const query = stripSecretTokens(String(body.query || latest)).slice(0, 4_000);
    const isCoderMode = body.chat?.isCoderMode === true;
    const previousReply = [...history].reverse().find((m) => m.role === "assistant")?.content.slice(-600) ?? "";
    const intent = await decideIntent({ text: query, mode: isCoderMode ? "coder" : "chat", previousReply });
    const parallel = body.chat?.parallelAgentsEnabled === true || intent.parallel;
    const toolToken = body.userId && intent.tools && !parallel
      ? await prepareTools(req, body, query, history, intent.domains).catch(() => null)
      : null;

    const res = await fetch(new URL("/api/chat", req.url), {
      method: "POST",
      headers: { ...forwardedHeaders(req), [TURN_RUN_HEADER]: body.runId },
      cache: "no-store",
      signal: AbortSignal.timeout(120_000),
      body: JSON.stringify({
        ...body.chat,
        sessionId: body.sessionId,
        userId: body.userId,
        chatId: body.chatId,
        durableMessageId: body.assistantMessageId,
        progressLanguage: body.lang,
        messages: history,
        toolsNeeded: intent.tools,
        intentDomains: intent.domains,
        ...(parallel ? { parallelAgentsEnabled: true } : {}),
        ...(toolToken ? { nativeToolToken: toolToken } : {}),
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      // A quota pause already saved its own explanation into the reply; other refusals did not.
      const row = await readTurnRow(body.chatId, body.assistantMessageId);
      if ((row?.progress as { backgroundStatus?: string } | null)?.backgroundStatus === "running") {
        await fail(body, res.status === 429 && typeof data?.message === "string" ? `⚠️ ${data.message}` : undefined);
      }
      return;
    }
    // The chat request keeps writing to the database on its own.
    void res.body?.cancel().catch(() => {});
  } catch (error) {
    console.error("[chat-turn] Server continuation failed:", error instanceof Error ? error.message : "unknown");
    await fail(body);
  }
}

export async function POST(req: NextRequest) {
  const body: Body | null = await req.json().catch(() => null);
  if (!body || !isValidSessionId(body.sessionId) || !isValidUuid(body.chatId) || !isValidUuid(body.assistantMessageId)) {
    return json({ error: "Invalid turn." }, 400);
  }
  // A heartbeat only refreshes a lease in the caller's own chat, so it skips the account lookup.
  if (body.userId && body.action !== "beat") {
    const verified = await requireVerifiedUser(req, body.userId);
    if (verified.response) return verified.response;
  }
  const { action, sessionId, chatId, assistantMessageId } = body;
  const lang = body.lang === "si" ? "si" : "en";
  const admin = getSupabaseAdmin();

  if (action === "begin") {
    if (!isValidUuid(body.userMessageId) || typeof body.userContent !== "string" || !body.userContent ||
        body.userContent.length > 100_000 || !Array.isArray(body.history) || body.history.length === 0) {
      return json({ error: "Invalid turn." }, 400);
    }
    if (body.newChat) {
      const { error } = await admin.from("chats").insert({
        id: chatId,
        session_id: sessionId,
        title: String(body.title || "New chat").slice(0, 160),
        model_id: String(body.chat?.modelId || "nexio-1.1").slice(0, 120),
      } as never);
      if (error && error.code !== "23505") return json({ error: "Unable to create chat." }, 500);
    }
    if (!(await ownsChat(chatId, sessionId))) return json({ error: "Chat not found for this session." }, 404);

    const saved = await admin.from("messages")
      .insert({ id: body.userMessageId, chat_id: chatId, role: "user", content: stripSecretTokens(body.userContent), model_id: null } as never);
    if (saved.error && saved.error.code !== "23505") return json({ error: "Unable to save the message." }, 500);
    const lease = { owner: "browser" as const, beat: Date.now(), runId: randomUUID() };
    const placeholder = await admin.from("messages").insert({
      id: assistantMessageId,
      chat_id: chatId,
      role: "assistant",
      content: "",
      model_id: String(body.persistedModelId || "").slice(0, 120) || null,
      progress: leaseProgress(lang, lease),
    } as never);
    // Without the progress column the message is still saved; only the server takeover is unavailable.
    if (placeholder.error) return json({ saved: true, guarded: false });
    await admin.from("chats").update({ updated_at: new Date().toISOString() }).eq("id", chatId).eq("session_id", sessionId);
    after(() => watch(req, body));
    return json({ saved: true, guarded: true });
  }

  if (!(await ownsChat(chatId, sessionId))) return json({ error: "Chat not found for this session." }, 404);

  if (action === "beat") {
    const lease = readLease((await readTurnRow(chatId, assistantMessageId))?.progress);
    if (!lease) return json({ active: false });
    if (lease.owner === "server") return json({ active: false, takenOver: true });
    await swapLease(chatId, assistantMessageId, lease, leaseProgress(lang, { ...lease, beat: Date.now() }));
    return json({ active: true });
  }

  if (action === "cancel") {
    const ids = [assistantMessageId, ...(isValidUuid(body.userMessageId) ? [body.userMessageId] : [])];
    // Claiming first stops the watcher from answering a message that is being removed.
    await claimTurnForChat(chatId, assistantMessageId, null, lang);
    await admin.from("messages").delete().eq("chat_id", chatId).in("id", ids);
    if (body.newChat) await admin.from("chats").delete().eq("id", chatId).eq("session_id", sessionId);
    return json({ ok: true });
  }

  if (action === "watch") {
    after(() => watch(req, body));
    return json({ ok: true });
  }

  if (action === "run") {
    const lease = readLease((await readTurnRow(chatId, assistantMessageId))?.progress);
    if (!lease || lease.owner !== "server" || lease.runId !== body.runId || !Array.isArray(body.history)) {
      return json({ error: "This turn is not waiting for the server." }, 409);
    }
    after(() => run(req, body));
    return json({ ok: true });
  }

  return json({ error: "Unknown action." }, 400);
}
