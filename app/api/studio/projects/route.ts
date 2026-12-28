// KYVORIX AI — saved AI Studio projects. Every request is limited to the signed-in user's own rows.
import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { cleanProjectFiles, cleanProjectName, MAX_PROJECTS, MAX_VERSIONS } from "@/lib/studioProject";
import { isValidUuid } from "@/lib/backgroundChat.server";

export const runtime = "nodejs";

const json = (payload: unknown, status = 200) => Response.json(payload, { status, headers: { "Cache-Control": "no-store" } });

const table = () => getSupabaseAdmin().from("studio_projects");

function databaseError(error: { code?: string; message?: string }) {
  const missing = error.code === "42P01" || error.code === "PGRST205";
  if (!missing) console.error("[studio] Database error:", error.code ?? "unknown");
  return json({ error: missing ? "Project saving is not set up yet: run migrations/028_studio_projects.sql in Supabase." : "The project could not be saved or loaded." }, missing ? 503 : 500);
}

type Row = { id: string; name: string; version: number; created_at: string };

export async function GET(req: NextRequest) {
  const verified = await requireVerifiedUser(req);
  if (verified.response) return verified.response;
  const id = req.nextUrl.searchParams.get("id");
  if (id) {
    if (!isValidUuid(id)) return json({ error: "Project not found." }, 404);
    const { data, error } = await table().select("id,name,version,files,created_at").eq("id", id).eq("user_id", verified.user.id).maybeSingle();
    if (error) return databaseError(error);
    return data ? json({ project: data }) : json({ error: "Project not found." }, 404);
  }
  const { data, error } = await table().select("id,name,version,created_at").eq("user_id", verified.user.id).order("created_at", { ascending: false }).limit(MAX_PROJECTS * MAX_VERSIONS);
  if (error) return databaseError(error);
  const latest = new Map<string, Row>();
  for (const row of (data ?? []) as Row[]) {
    const known = latest.get(row.name);
    if (!known || row.version > known.version) latest.set(row.name, row);
  }
  return json({ projects: [...latest.values()] });
}

export async function POST(req: NextRequest) {
  const verified = await requireVerifiedUser(req);
  if (verified.response) return verified.response;
  const body = await req.json().catch(() => null);
  const name = cleanProjectName(body?.name);
  const files = cleanProjectFiles(body?.files);
  if (!name || !files) return json({ error: "Give the project a name; its files must be under 400 KB in total." }, 400);

  const { data, error } = await table().select("id,name,version").eq("user_id", verified.user.id).limit(MAX_PROJECTS * MAX_VERSIONS);
  if (error) return databaseError(error);
  const rows = (data ?? []) as Row[];
  const versions = rows.filter((row) => row.name === name).sort((a, b) => a.version - b.version);
  if (!versions.length && new Set(rows.map((row) => row.name)).size >= MAX_PROJECTS) {
    return json({ error: `You can keep ${MAX_PROJECTS} projects. Delete one first.` }, 409);
  }
  const version = (versions.at(-1)?.version ?? 0) + 1;
  const saved = await table().insert({ user_id: verified.user.id, name, version, files } as never);
  if (saved.error) return databaseError(saved.error);
  const old = versions.slice(0, Math.max(0, versions.length + 1 - MAX_VERSIONS)).map((row) => row.id);
  if (old.length) await table().delete().eq("user_id", verified.user.id).in("id", old);
  return json({ name, version });
}

/** Removes a project with all its versions. */
export async function DELETE(req: NextRequest) {
  const verified = await requireVerifiedUser(req);
  if (verified.response) return verified.response;
  const name = cleanProjectName(req.nextUrl.searchParams.get("name"));
  if (!name) return json({ error: "Project not found." }, 404);
  const { error } = await table().delete().eq("user_id", verified.user.id).eq("name", name);
  return error ? databaseError(error) : json({ ok: true });
}
