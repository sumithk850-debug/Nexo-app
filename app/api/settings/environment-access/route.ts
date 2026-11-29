import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  const { data, error } = await getSupabaseAdmin()
    .from("user_settings")
    .select("environment_access_enabled")
    .eq("user_id", auth.user.id)
    .maybeSingle();

  if (error) {
    console.error("[environment-access:read]", error.message);
    return NextResponse.json({ error: "Could not read Environment Access." }, { status: 503 });
  }

  return NextResponse.json(
    { enabled: data?.environment_access_enabled === true },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function PATCH(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  let body: { enabled?: unknown };
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid Environment Access setting." }, { status: 400 });
  }
  if (typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "Environment Access must be a boolean value." }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const values = {
    environment_access_enabled: body.enabled,
    updated_at: new Date().toISOString(),
  };

  const { data: updated, error: updateError } = await admin
    .from("user_settings")
    .update(values)
    .eq("user_id", auth.user.id)
    .select("environment_access_enabled")
    .maybeSingle();

  if (updateError) {
    console.error("[environment-access:update]", updateError.message);
    return NextResponse.json({ error: "Could not save Environment Access." }, { status: 503 });
  }

  if (!updated) {
    const { data: inserted, error: insertError } = await admin
      .from("user_settings")
      .insert({ user_id: auth.user.id, ...values })
      .select("environment_access_enabled")
      .single();

    if (insertError || !inserted) {
      console.error("[environment-access:insert]", insertError?.message ?? "No row returned");
      return NextResponse.json({ error: "Could not save Environment Access." }, { status: 503 });
    }

    return NextResponse.json(
      { enabled: inserted.environment_access_enabled === true },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    { enabled: updated.environment_access_enabled === true },
    { headers: { "Cache-Control": "no-store" } }
  );
}
