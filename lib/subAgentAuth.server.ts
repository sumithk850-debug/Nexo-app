import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

export const SUB_AGENT_SIG_HEADER = "x-kyvorix-subagent-sig";
const SUB_AGENT_KEY_CONTEXT = "kyvorix-parallel-subagent-v1";
const SUB_AGENT_TOKEN_TTL_MS = 5 * 60 * 1000;

export interface SubAgentAuthPayload {
  userId?: string;
  sessionId: string;
  subAgentId: string;
  issuedAt: number;
}

function resolveSigningSecret(): string | null {
  const secret =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.CRON_SECRET ||
    process.env.GITHUB_TOKEN_ENCRYPTION_KEY;
  return secret && secret.length >= 16 ? secret : null;
}

function deriveKey(secret: string): string {
  return createHmac("sha256", secret).update(SUB_AGENT_KEY_CONTEXT).digest("hex");
}

export function signSubAgentToken(input: {
  userId?: string;
  sessionId: string;
  subAgentId: string;
}): string | null {
  const secret = resolveSigningSecret();
  if (!secret) return null;
  const payload: SubAgentAuthPayload = {
    ...(input.userId ? { userId: input.userId } : {}),
    sessionId: input.sessionId,
    subAgentId: input.subAgentId,
    issuedAt: Date.now(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const sig = createHmac("sha256", deriveKey(secret)).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySubAgentToken(token: string | null | undefined): SubAgentAuthPayload | null {
  if (!token || typeof token !== "string" || token.length > 4096) return null;
  const secret = resolveSigningSecret();
  if (!secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, suppliedSig] = parts;
  if (!encoded || !suppliedSig) return null;
  try {
    const expected = createHmac("sha256", deriveKey(secret)).update(encoded).digest();
    const actual = Buffer.from(suppliedSig, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf-8")) as Partial<SubAgentAuthPayload>;
    if (
      typeof parsed.sessionId !== "string" ||
      !parsed.sessionId ||
      typeof parsed.subAgentId !== "string" ||
      !parsed.subAgentId ||
      typeof parsed.issuedAt !== "number" ||
      !Number.isFinite(parsed.issuedAt) ||
      Date.now() - parsed.issuedAt > SUB_AGENT_TOKEN_TTL_MS ||
      parsed.issuedAt > Date.now() + 30_000
    ) {
      return null;
    }
    return {
      ...(typeof parsed.userId === "string" && parsed.userId ? { userId: parsed.userId } : {}),
      sessionId: parsed.sessionId,
      subAgentId: parsed.subAgentId,
      issuedAt: parsed.issuedAt,
    };
  } catch {
    return null;
  }
}
