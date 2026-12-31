import { trimActionEvents } from "./toolCallDisplay";
import "server-only";
import { normalizeTaskPlan } from "./taskPlan";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { NativeToolLoopResult } from "@/lib/nativeTools.server";

type VerifiedNativeToolContext = Pick<NativeToolLoopResult, "contextBlock" | "usedTools" | "githubActivities" | "actionEvents" | "tokenRequests" | "unfinishedPlan" | "notRun"> & { segment?: number };
type SignedNativeToolPayload = VerifiedNativeToolContext & { userId: string; query: string; issuedAt: number };

/** toolContext caps its JSON at 130k chars; the signed copy must hold all of it or the model would see a cut-off result. */
export const SIGNED_CONTEXT_MAX_CHARS = 140_000;
const MAX_TOKEN_CHARS = 280_000;

function signingSecret(): string {
  // A dedicated secret is preferred; the service-role key remains a fallback so existing deployments keep working.
  const secret = process.env.TOOL_SIGNING_SECRET && process.env.TOOL_SIGNING_SECRET.length >= 32 ? process.env.TOOL_SIGNING_SECRET : process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || secret.length < 32) throw new Error("Server signing secret is unavailable.");
  return secret;
}

export function signNativeToolContext(input: { userId: string; query: string; result: NativeToolLoopResult; segment?: number }): string {
  const payload: SignedNativeToolPayload = {
    userId: input.userId,
    query: input.query.trim().slice(0, 4_000),
    contextBlock: input.result.contextBlock.slice(0, SIGNED_CONTEXT_MAX_CHARS),
    usedTools: input.result.usedTools.slice(0, 20),
    githubActivities: (input.result.githubActivities ?? []).slice(0, 8),
    actionEvents: trimActionEvents(input.result.actionEvents ?? [], 24),
    tokenRequests: (input.result.tokenRequests ?? []).slice(0, 3),
    ...(input.result.unfinishedPlan ? { unfinishedPlan: input.result.unfinishedPlan } : {}),
    ...(input.result.notRun ? { notRun: { message: input.result.notRun.message.slice(0, 600) } } : {}),
    segment: input.segment ?? 0,
    issuedAt: Date.now(),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", signingSecret()).update(encoded).digest("base64url");
  return encoded + "." + signature;
}

export function verifyNativeToolContext(token: unknown, userId: string | undefined, expectedQuery: string): VerifiedNativeToolContext | null {
  if (!userId || typeof token !== "string" || token.length > MAX_TOKEN_CHARS) return null;
  const [encoded, suppliedSignature, extra] = token.split(".");
  if (!encoded || !suppliedSignature || extra !== undefined) return null;
  try {
    const expectedSignature = createHmac("sha256", signingSecret()).update(encoded).digest();
    const actualSignature = Buffer.from(suppliedSignature, "base64url");
    if (actualSignature.length !== expectedSignature.length || !timingSafeEqual(actualSignature, expectedSignature)) return null;
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SignedNativeToolPayload;
    if (
      payload.userId !== userId ||
      payload.query !== expectedQuery.trim().slice(0, 4_000) ||
      !Number.isFinite(payload.issuedAt) ||
      Date.now() - payload.issuedAt > 10 * 60 * 1000 ||
      payload.issuedAt > Date.now() + 30_000 ||
      typeof payload.contextBlock !== "string" ||
      !Array.isArray(payload.usedTools) ||
      !Array.isArray(payload.githubActivities) ||
      !Array.isArray(payload.actionEvents)
    ) return null;
    return {
      contextBlock: payload.contextBlock,
      usedTools: payload.usedTools,
      githubActivities: payload.githubActivities,
      actionEvents: payload.actionEvents,
      ...(payload.unfinishedPlan ? { unfinishedPlan: normalizeTaskPlan(payload.unfinishedPlan) } : {}),
      ...(typeof payload.notRun?.message === "string" ? { notRun: { message: payload.notRun.message.slice(0, 600) } } : {}),
      segment: Number.isInteger(payload.segment) ? payload.segment : 0,
      tokenRequests: Array.isArray(payload.tokenRequests) ? payload.tokenRequests.filter((item): item is string => typeof item === "string").slice(0, 3) : [],
    };
  } catch {
    return null;
  }
}
