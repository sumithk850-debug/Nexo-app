import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import {
  prepareProgressForStorage,
  type BackgroundExecutionStatus,
  type ProgressLanguage,
  type ProgressSnapshot,
} from "@/lib/progressSteps";
import { readLease } from "@/lib/turnGuard";
import { CHECKPOINT_RESUME_COOLDOWN_MS } from "@/lib/checkpointSupervisor";

export const BACKGROUND_RESUME_HEADER = "x-kyvorix-background-resume";
const BACKGROUND_TOKEN_TTL_MS = 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface BackgroundResumePayload {
  userId?: string;
  sessionId: string;
  chatId: string;
  durableMessageId: string;
  issuedAt: number;
}

function backgroundSigningSecret(): string | null {
  const secret =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.CRON_SECRET ||
    process.env.GITHUB_TOKEN_ENCRYPTION_KEY;
  return secret && secret.length >= 16 ? secret : null;
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function signBackgroundResumeToken(input: {
  userId?: string;
  sessionId: string;
  chatId: string;
  durableMessageId: string;
}): string | null {
  const secret = backgroundSigningSecret();
  if (!secret) return null;
  const payload: BackgroundResumePayload = {
    ...(input.userId ? { userId: input.userId } : {}),
    sessionId: input.sessionId,
    chatId: input.chatId,
    durableMessageId: input.durableMessageId,
    issuedAt: Date.now(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const sig = createHmac("sha256", secret).update("kyvorix-bg:" + encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyBackgroundResumeToken(token: string | null | undefined): BackgroundResumePayload | null {
  if (!token || typeof token !== "string" || token.length > 8_000) return null;
  const secret = backgroundSigningSecret();
  if (!secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, suppliedSig] = parts;
  if (!encoded || !suppliedSig) return null;
  try {
    const expected = createHmac("sha256", secret).update("kyvorix-bg:" + encoded).digest();
    const actual = Buffer.from(suppliedSig, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf-8")) as Partial<BackgroundResumePayload>;
    if (
      typeof parsed.sessionId !== "string" ||
      !isValidUuid(parsed.chatId) ||
      !isValidUuid(parsed.durableMessageId) ||
      typeof parsed.issuedAt !== "number" ||
      !Number.isFinite(parsed.issuedAt) ||
      Date.now() - parsed.issuedAt > BACKGROUND_TOKEN_TTL_MS ||
      parsed.issuedAt > Date.now() + 30_000
    ) {
      return null;
    }
    return {
      ...(typeof parsed.userId === "string" && parsed.userId ? { userId: parsed.userId } : {}),
      sessionId: parsed.sessionId,
      chatId: parsed.chatId,
      durableMessageId: parsed.durableMessageId,
      issuedAt: parsed.issuedAt,
    };
  } catch {
    return null;
  }
}

export async function ensureBackgroundAssistantMessage(input: {
  chatId: string;
  sessionId: string;
  durableMessageId?: string;
  modelId?: string;
  lang?: ProgressLanguage;
  initialContent?: string;
}): Promise<string | null> {
  if (!isValidUuid(input.chatId) || !input.sessionId) return null;
  try {
    const admin = getSupabaseAdmin();
    const { data: ownedChat } = await admin
      .from("chats")
      .select("id")
      .eq("id", input.chatId)
      .eq("session_id", input.sessionId)
      .maybeSingle();
    if (!ownedChat) return null;

    if (isValidUuid(input.durableMessageId)) {
      const { data: existing } = await admin
        .from("messages")
        .select("id")
        .eq("id", input.durableMessageId)
        .eq("chat_id", input.chatId)
        .eq("role", "assistant")
        .maybeSingle();
      if (existing?.id) return existing.id;
    }

    const progress: ProgressSnapshot = {
      lang: input.lang === "si" ? "si" : "en",
      steps: [],
      backgroundStatus: "running",
    };
    const row = {
      chat_id: input.chatId,
      role: "assistant",
      content: (input.initialContent ?? "").slice(0, 100_000),
      model_id: typeof input.modelId === "string" ? input.modelId.slice(0, 120) || null : null,
      progress,
    };
    let { data, error } = await admin.from("messages").insert(row as any).select("id").single();
    if (error && /progress/i.test(error.message ?? "")) {
      ({ data, error } = await admin
        .from("messages")
        .insert({
          chat_id: row.chat_id,
          role: row.role,
          content: row.content,
          model_id: row.model_id,
        })
        .select("id")
        .single());
    }
    return !error && typeof data?.id === "string" ? data.id : null;
  } catch {
    return null;
  }
}

export async function flushBackgroundAssistantMessage(input: {
  chatId: string;
  sessionId: string;
  messageId: string;
  content: string;
  modelId?: string;
  lang?: ProgressLanguage;
  backgroundStatus: BackgroundExecutionStatus;
  progress?: ProgressSnapshot | null;
}): Promise<void> {
  if (!isValidUuid(input.chatId) || !isValidUuid(input.messageId) || !input.sessionId) return;
  try {
    const admin = getSupabaseAdmin();
    const { data: ownedChat } = await admin
      .from("chats")
      .select("id")
      .eq("id", input.chatId)
      .eq("session_id", input.sessionId)
      .maybeSingle();
    if (!ownedChat) return;

    const mergedProgress = prepareProgressForStorage({
      lang: input.progress?.lang ?? (input.lang === "si" ? "si" : "en"),
      steps: input.progress?.steps ?? [],
      ...(input.progress?.headline ? { headline: input.progress.headline } : {}),
      ...(input.progress?.thoughtSummary ? { thoughtSummary: input.progress.thoughtSummary } : {}),
      ...(input.progress?.toolEvents?.length ? { toolEvents: input.progress.toolEvents } : {}),
      ...(input.progress?.quotaPause ? { quotaPause: input.progress.quotaPause } : {}),
      backgroundStatus: input.backgroundStatus,
    });

    // A turn the server took over keeps that mark through every later write (see lib/turnGuard.server.ts).
    const { data: current } = await admin
      .from("messages")
      .select("progress")
      .eq("id", input.messageId)
      .eq("chat_id", input.chatId)
      .maybeSingle();
    const lease = readLease((current as { progress?: unknown } | null)?.progress);
    if (mergedProgress && lease?.owner === "server") Object.assign(mergedProgress, { turn: lease });

    const updatePayload: Record<string, unknown> = {
      content: input.content.slice(0, 100_000),
      ...(typeof input.modelId === "string" ? { model_id: input.modelId.slice(0, 120) || null } : {}),
      ...(mergedProgress ? { progress: mergedProgress } : {}),
    };

    let { error } = await admin
      .from("messages")
      .update(updatePayload)
      .eq("id", input.messageId)
      .eq("chat_id", input.chatId)
      .eq("role", "assistant");

    if (error && mergedProgress && /progress/i.test(error.message ?? "")) {
      await admin
        .from("messages")
        .update({
          content: updatePayload.content,
          ...(updatePayload.model_id !== undefined ? { model_id: updatePayload.model_id } : {}),
        })
        .eq("id", input.messageId)
        .eq("chat_id", input.chatId)
        .eq("role", "assistant");
    }

    await admin
      .from("chats")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", input.chatId)
      .eq("session_id", input.sessionId);
  } catch (error) {
    console.warn("[background-chat:flush]", error instanceof Error ? error.message : "unknown");
  }
}

export async function isBackgroundAssistantStopped(chatId: string, messageId: string): Promise<boolean> {
  if (!isValidUuid(chatId) || !isValidUuid(messageId)) return false;
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("messages")
      .select("progress")
      .eq("id", messageId)
      .eq("chat_id", chatId)
      .maybeSingle();
    if (error || !data) return false;
    const progress = (data as { progress?: { backgroundStatus?: unknown } }).progress;
    return progress?.backgroundStatus === "stopped";
  } catch {
    return false;
  }
}

export async function dispatchBackgroundChatResume(input: {
  originUrl: string;
  body: Record<string, unknown>;
  userId?: string;
  sessionId: string;
  chatId: string;
  durableMessageId: string;
}): Promise<boolean> {
  const token = signBackgroundResumeToken({
    userId: input.userId,
    sessionId: input.sessionId,
    chatId: input.chatId,
    durableMessageId: input.durableMessageId,
  });
  if (!token) return false;

  await new Promise((resolve) => setTimeout(resolve, CHECKPOINT_RESUME_COOLDOWN_MS));

  const targetUrl = new URL("/api/chat", input.originUrl).toString();
  const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET ?? "";
  try {
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [BACKGROUND_RESUME_HEADER]: token,
        ...(bypassSecret ? { "x-vercel-protection-bypass": bypassSecret } : {}),
      },
      body: JSON.stringify(input.body),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    // Consume nothing further—just ensure the next Vercel invocation started cleanly.
    void res.body?.cancel().catch(() => {});
    return res.ok;
  } catch (error) {
    console.warn("[background-chat:resume-dispatch]", error instanceof Error ? error.message : "unknown");
    return false;
  }
}
