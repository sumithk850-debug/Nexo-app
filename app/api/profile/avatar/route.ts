import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUCKET = "generated-images";
const MAX_BYTES = 5 * 1024 * 1024;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  let form: FormData;
  try { form = await req.formData(); } catch { return jsonError("Invalid image upload.", 400); }
  const file = form.get("file");
  if (!(file instanceof File)) return jsonError("Choose a JPG or PNG image first.", 400);
  if (file.size <= 0 || file.size > MAX_BYTES) return jsonError("Profile images must be smaller than 5 MB.", 413);
  if (file.type !== "image/jpeg" && file.type !== "image/png") return jsonError("Only JPG and PNG images are supported.", 415);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  if ((file.type === "image/jpeg" && !isJpeg) || (file.type === "image/png" && !isPng)) {
    return jsonError("The selected file is not a valid JPG or PNG image.", 415);
  }

  const admin = getSupabaseAdmin();
  const { data: existing, error: readError } = await admin.auth.admin.getUserById(auth.user.id);
  if (readError || !existing.user) return jsonError("Could not verify your profile.", 503);

  const extension = file.type === "image/jpeg" ? "jpg" : "png";
  const path = `profile-avatars/${auth.user.id}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await admin.storage.from(BUCKET).upload(path, bytes, {
    contentType: file.type,
    cacheControl: "3600",
    upsert: false,
  });
  if (uploadError) {
    console.error("[profile-avatar:upload]", uploadError.message);
    return jsonError("Could not upload your profile image. Please try again.", 503);
  }

  const { data: publicData } = admin.storage.from(BUCKET).getPublicUrl(path);
  const metadata = existing.user.user_metadata ?? {};
  const { error: updateError } = await admin.auth.admin.updateUserById(auth.user.id, {
    user_metadata: { ...metadata, avatar_url: publicData.publicUrl, avatar_path: path },
  });

  if (updateError) {
    await admin.storage.from(BUCKET).remove([path]).catch(() => undefined);
    console.error("[profile-avatar:metadata]", updateError.message);
    return jsonError("The image uploaded, but the profile could not be updated.", 503);
  }

  const previousPath = metadata.avatar_path;
  if (typeof previousPath === "string" && previousPath.startsWith(`profile-avatars/${auth.user.id}/`) && previousPath !== path) {
    await admin.storage.from(BUCKET).remove([previousPath]);
  }

  return NextResponse.json({ avatarUrl: publicData.publicUrl }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  const admin = getSupabaseAdmin();
  const { data: existing, error: readError } = await admin.auth.admin.getUserById(auth.user.id);
  if (readError || !existing.user) return jsonError("Could not verify your profile.", 503);

  const metadata = existing.user.user_metadata ?? {};
  const previousPath = metadata.avatar_path;
  const { error: updateError } = await admin.auth.admin.updateUserById(auth.user.id, {
    user_metadata: { ...metadata, avatar_url: null, avatar_path: null },
  });
  if (updateError) return jsonError("Could not remove your profile image.", 503);

  if (typeof previousPath === "string" && previousPath.startsWith(`profile-avatars/${auth.user.id}/`)) {
    const { error } = await admin.storage.from(BUCKET).remove([previousPath]);
    if (error) console.error("[profile-avatar:remove]", error.message);
  }

  return NextResponse.json({ avatarUrl: null }, { headers: { "Cache-Control": "no-store" } });
}
