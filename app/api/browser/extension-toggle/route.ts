import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getBrowserExtensionEnabled, setBrowserExtensionEnabled } from "@/lib/browserExtensionGate.server";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const requestedUserId = request.nextUrl.searchParams.get("userId");
  const verified = requestedUserId ? await requireVerifiedUser(request, requestedUserId) : null;
  if (verified?.response) return verified.response;
  if (!verified?.user.id) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const enabled = await getBrowserExtensionEnabled(verified.user.id);
  return NextResponse.json({ enabled }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const requestedUserId = typeof body?.userId === "string" ? body.userId : null;
  const verified = requestedUserId ? await requireVerifiedUser(request, requestedUserId) : null;
  if (verified?.response) return verified.response;
  if (!verified?.user.id) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  if (typeof body?.enabled !== "boolean") {
    return NextResponse.json({ error: "enabled must be a boolean." }, { status: 400 });
  }
  try {
    const enabled = await setBrowserExtensionEnabled(verified.user.id, body.enabled);
    return NextResponse.json({ enabled }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Browser extension preference update failed:", error);
    return NextResponse.json({ error: "Browser extension preference could not be saved." }, { status: 500 });
  }
}
