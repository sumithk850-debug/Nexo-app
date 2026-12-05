import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

export const runtime = "nodejs";
export const maxDuration = 60;

const BUCKET = "generated-images";
const MODEL = "@cf/black-forest-labs/flux-1-schnell";
const GEMINI_MODEL = "gemini-2.5-flash";
const MAX_PROMPT_CHARS = 2000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function dailyLimitPerUser(): number {
  const value = Number(process.env.IMAGE_DAILY_LIMIT_PER_USER);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 5;
}

function imageSteps(): number {
  const value = Number(process.env.CLOUDFLARE_IMAGE_STEPS);
  return Number.isFinite(value) ? Math.min(8, Math.max(1, Math.floor(value))) : 4;
}

function normalizeAccountId(value: string | undefined): string {
  return (value ?? "").trim();
}

function safeProviderDetail(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const candidate = payload as { errors?: unknown; messages?: unknown };
  const values = [candidate.errors, candidate.messages]
    .flatMap((value) => Array.isArray(value) ? value : [value])
    .flatMap((value) => {
      if (typeof value === "string") return [value];
      if (!value || typeof value !== "object") return [];
      const item = value as Record<string, unknown>;
      return [item.message, item.code]
        .filter((entry): entry is string => typeof entry === "string")
        .slice(0, 2);
    })
    .map((value) => value.replace(/[\r\n]+/g, " ").trim())
    .filter(Boolean);
  return values.length > 0 ? values.slice(0, 2).join(" — ").slice(0, 240) : undefined;
}

async function translatePromptToEnglish(prompt: string): Promise<{ prompt: string; translated: boolean; warning?: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || /^[\x00-\x7F]*$/.test(prompt)) return { prompt, translated: false };

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{
            role: "user",
            parts: [{
              text: [
                "Convert the user's image request into one precise English prompt for a text-to-image model.",
                "Preserve the requested subject, people, objects, style, mood, composition, colors, setting, and any exact visible text.",
                "Do not add unrelated content. Return only the final English image prompt, with no quotes, explanation, or markdown.",
                `User request: ${prompt}`,
              ].join("\n\n"),
            }],
          }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 512 },
        }),
        signal: AbortSignal.timeout(8_000),
      },
    );
    const payload = (await response.json().catch(() => null)) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
    } | null;
    const translated = payload?.candidates?.[0]?.content?.parts?.find((part) => typeof part.text === "string")?.text;
    if (response.ok && typeof translated === "string") {
      const cleaned = translated.replace(/^```(?:text)?\s*/i, "").replace(/\s*```$/i, "").trim().slice(0, MAX_PROMPT_CHARS);
      if (cleaned) return { prompt: cleaned, translated: true };
    }
    return { prompt, translated: false, warning: "English prompt preparation was unavailable, so the original prompt was used." };
  } catch {
    return { prompt, translated: false, warning: "English prompt preparation timed out, so the original prompt was used." };
  }
}

export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  try {
    const body = await request.json().catch(() => ({}));
    const userId = typeof body.userId === "string" ? body.userId : "";
    const originalPrompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, MAX_PROMPT_CHARS) : "";
    if (!userId || !originalPrompt) {
      return Response.json({ code: "invalid_request", error: "A signed-in user and a prompt are required." }, { status: 400 });
    }

    const verified = await requireVerifiedUser(request, userId);
    if (verified.response) return verified.response;

    const accountId = normalizeAccountId(process.env.CLOUDFLARE_ACCOUNT_ID);
    const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() ?? "";
    if (!/^[a-f0-9]{32}$/i.test(accountId)) {
      console.error(`[image:${requestId}] invalid CLOUDFLARE_ACCOUNT_ID format`, { length: accountId.length });
      return Response.json({ code: "not_configured", error: "Cloudflare Account ID is missing or invalid. It must be 32 hexadecimal characters." }, { status: 503 });
    }
    if (!apiToken) {
      console.error(`[image:${requestId}] missing CLOUDFLARE_API_TOKEN`);
      return Response.json({ code: "not_configured", error: "Cloudflare API token is missing from the production server." }, { status: 503 });
    }

    const prepared = await translatePromptToEnglish(originalPrompt);
    const admin = getSupabaseAdmin();
    const day = new Date().toISOString().slice(0, 10);
    const folder = verified.user.id + "/" + day;

    const existing = await admin.storage.from(BUCKET).list(folder, { limit: 100 });
    if (existing.error) {
      console.error(`[image:${requestId}] storage list failed`, { message: existing.error.message });
      return Response.json({ code: "storage_error", error: "Image storage could not be reached. Check the generated-images bucket and Supabase server settings." }, { status: 502 });
    }
    if ((existing.data?.length ?? 0) >= dailyLimitPerUser()) {
      return Response.json({ code: "user_limit", error: "Daily image limit reached." }, { status: 429 });
    }

    const providerUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${MODEL}`;
    const cloudflareResponse = await fetch(providerUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: prepared.prompt, steps: imageSteps() }),
      signal: AbortSignal.timeout(45_000),
    });
    const payload = (await cloudflareResponse.json().catch(() => null)) as
      | { result?: { image?: unknown }; image?: unknown; errors?: unknown; messages?: unknown }
      | null;
    const base64 = payload?.result?.image ?? payload?.image;
    if (!cloudflareResponse.ok || typeof base64 !== "string" || !base64) {
      const detail = safeProviderDetail(payload);
      console.error(`[image:${requestId}] Cloudflare request failed`, { status: cloudflareResponse.status, detail });
      return Response.json({
        code: "provider_error",
        error: detail ? `Cloudflare image generation failed: ${detail}` : `Cloudflare image generation failed (HTTP ${cloudflareResponse.status}). Check the token's Workers AI permission and account scope.`,
      }, { status: 502 });
    }

    const bytes = Buffer.from(base64, "base64");
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
      console.error(`[image:${requestId}] invalid image bytes`, { bytes: bytes.length });
      return Response.json({ code: "provider_error", error: "Cloudflare returned an unusable image." }, { status: 502 });
    }

    const path = `${folder}/${randomUUID()}.jpg`;
    const uploaded = await admin.storage.from(BUCKET).upload(path, bytes, {
      contentType: "image/jpeg",
      cacheControl: "31536000",
      upsert: false,
    });
    if (uploaded.error) {
      console.error(`[image:${requestId}] storage upload failed`, { message: uploaded.error.message });
      return Response.json({ code: "storage_error", error: "The image was generated but could not be stored in Supabase Storage." }, { status: 502 });
    }

    const imageUrl = admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    return Response.json({
      imageUrl,
      model: "flux-1-schnell",
      promptTranslated: prepared.translated,
      warning: prepared.warning,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    if (message.includes("Server-side Supabase access is not configured")) {
      console.error(`[image:${requestId}] Supabase server configuration missing`);
      return Response.json({ code: "storage_not_configured", error: "Supabase image storage is not configured on the production server." }, { status: 503 });
    }
    if (error instanceof DOMException && error.name === "TimeoutError") {
      console.error(`[image:${requestId}] request timed out`);
      return Response.json({ code: "timeout", error: "Image generation timed out. Please try again." }, { status: 504 });
    }
    console.error(`[image:${requestId}] unexpected failure`, { message });
    return Response.json({ code: "server_error", error: "Image generation failed unexpectedly. Please try again." }, { status: 500 });
  }
}
