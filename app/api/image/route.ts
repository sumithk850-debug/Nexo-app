import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

export const runtime = "nodejs";
export const maxDuration = 60;

const BUCKET = "generated-images";
const MODEL = "@cf/black-forest-labs/flux-1-schnell";
const MAX_PROMPT_CHARS = 2000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function dailyLimitPerUser(): number {
  const value = Number(process.env.IMAGE_DAILY_LIMIT_PER_USER);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 5;
}

// FLUX.1 schnell supports 1-8 steps; 4 is the model default and the cheapest.
function imageSteps(): number {
  const value = Number(process.env.CLOUDFLARE_IMAGE_STEPS);
  return Number.isFinite(value) ? Math.min(8, Math.max(1, Math.floor(value))) : 4;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const userId = typeof body.userId === "string" ? body.userId : "";
    const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, MAX_PROMPT_CHARS) : "";
    if (!userId || !prompt) {
      return Response.json({ error: "A signed-in user and a prompt are required." }, { status: 400 });
    }

    const verified = await requireVerifiedUser(request, userId);
    if (verified.response) return verified.response;

    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
    const apiToken = process.env.CLOUDFLARE_API_TOKEN ?? "";
    if (!/^[a-f0-9]{32}$/i.test(accountId) || !apiToken) {
      return Response.json({ code: "not_configured", error: "The image service is not configured." }, { status: 503 });
    }

    const admin = getSupabaseAdmin();
    const day = new Date().toISOString().slice(0, 10);
    const folder = verified.user.id + "/" + day;

    // Per-user daily cap: the Cloudflare free allowance is shared by every user of the app.
    const existing = await admin.storage.from(BUCKET).list(folder, { limit: 100 });
    if (!existing.error && (existing.data?.length ?? 0) >= dailyLimitPerUser()) {
      return Response.json({ code: "user_limit", error: "Daily image limit reached." }, { status: 429 });
    }

    const cloudflareResponse = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" + accountId + "/ai/run/" + MODEL,
      {
        method: "POST",
        headers: { Authorization: "Bearer " + apiToken, "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, steps: imageSteps() }),
        signal: AbortSignal.timeout(45_000),
      }
    );
    const payload = (await cloudflareResponse.json().catch(() => null)) as
      | { result?: { image?: unknown }; image?: unknown }
      | null;
    const base64 = payload?.result?.image ?? payload?.image;
    if (!cloudflareResponse.ok || typeof base64 !== "string" || !base64) {
      return Response.json({ code: "provider_error", error: "The image provider did not return an image." }, { status: 502 });
    }

    const bytes = Buffer.from(base64, "base64");
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
      return Response.json({ code: "provider_error", error: "The image provider returned an unusable image." }, { status: 502 });
    }

    const path = folder + "/" + randomUUID() + ".jpg";
    const uploaded = await admin.storage.from(BUCKET).upload(path, bytes, {
      contentType: "image/jpeg",
      cacheControl: "31536000",
      upsert: false,
    });
    if (uploaded.error) {
      return Response.json({ code: "storage_error", error: "The image could not be stored." }, { status: 502 });
    }

    const imageUrl = admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    return Response.json({ imageUrl, model: "flux-1-schnell" });
  } catch {
    return Response.json({ error: "Image generation failed." }, { status: 500 });
  }
}
