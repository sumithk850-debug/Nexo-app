import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import {
  deleteRepoPlaybook,
  distillAndStorePlaybook,
  listRepoPlaybooks,
  recordPlaybookOutcome,
  upsertRepoPlaybook,
} from "@/lib/repoPlaybooks.server";
import type { PlaybookSourceKind } from "@/lib/repoPlaybooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  const repo = req.nextUrl.searchParams.get("repo");
  const playbooks = await listRepoPlaybooks(auth.user.id, repo);
  return NextResponse.json({ playbooks }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  let body: Record<string, unknown> | null = null;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const action = typeof body?.action === "string" ? body.action : "create";

  if (action === "feedback") {
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) return NextResponse.json({ error: "Playbook ID is required." }, { status: 400 });
    const updated = await recordPlaybookOutcome(auth.user.id, id, Boolean(body?.helped));
    if (!updated) return NextResponse.json({ error: "Playbook not found." }, { status: 404 });
    return NextResponse.json({ playbook: updated }, { headers: { "Cache-Control": "no-store" } });
  }

  if (action === "distill") {
    const problemText = typeof body?.problemText === "string" ? body.problemText : "";
    const resolutionText = typeof body?.resolutionText === "string" ? body.resolutionText : "";
    const repoFullName = typeof body?.repoFullName === "string" ? body.repoFullName : null;
    const rawKind = body?.sourceKind;
    const sourceKind: PlaybookSourceKind =
      rawKind === "coder" || rawKind === "mission" || rawKind === "watcher" || rawKind === "self_heal" || rawKind === "chat"
        ? rawKind
        : "manual";
    const saved = await distillAndStorePlaybook({
      userId: auth.user.id,
      repoFullName,
      sourceKind,
      problemText,
      resolutionText,
    });
    if (!saved) return NextResponse.json({ error: "Could not distill a playbook from the supplied text." }, { status: 400 });
    return NextResponse.json({ playbook: saved }, { status: 201, headers: { "Cache-Control": "no-store" } });
  }

  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const symptom = typeof body?.symptom === "string" ? body.symptom.trim() : "";
  const rootCause = typeof body?.rootCause === "string" ? body.rootCause.trim() : "";
  const verifiedFix = typeof body?.verifiedFix === "string" ? body.verifiedFix.trim() : "";
  const preventionRule = typeof body?.preventionRule === "string" ? body.preventionRule.trim() : "";
  const repoFullName = typeof body?.repoFullName === "string" && body.repoFullName.trim() ? body.repoFullName.trim() : "global";
  const tags = Array.isArray(body?.tags)
    ? body.tags.filter((t): t is string => typeof t === "string").slice(0, 6)
    : [];

  if (!title || !symptom || !verifiedFix) {
    return NextResponse.json({ error: "Title, symptom, and verified fix are required." }, { status: 400 });
  }

  const playbook = await upsertRepoPlaybook({
    userId: auth.user.id,
    repoFullName,
    title,
    symptom,
    rootCause: rootCause || symptom,
    verifiedFix,
    preventionRule: preventionRule || verifiedFix,
    tags,
    sourceKind: "manual",
  });

  if (!playbook) return NextResponse.json({ error: "Could not save playbook." }, { status: 500 });
  return NextResponse.json({ playbook }, { status: 201, headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  const id = req.nextUrl.searchParams.get("id")?.trim() ?? "";
  if (!id) return NextResponse.json({ error: "Playbook ID is required." }, { status: 400 });

  const deleted = await deleteRepoPlaybook(auth.user.id, id);
  return NextResponse.json({ ok: deleted }, { headers: { "Cache-Control": "no-store" } });
}
