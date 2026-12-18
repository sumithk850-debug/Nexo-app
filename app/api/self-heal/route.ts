import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { advanceSelfHealLoop, listSelfHealLoops, startSelfHealLoop } from "@/lib/selfHealLoop.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  const loops = await listSelfHealLoops(auth.user.id);
  return NextResponse.json({ loops }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  let body: Record<string, unknown> | null = null;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid self-heal request." }, { status: 400 });
  }

  const action = body?.action === "advance" ? "advance" : "start";

  if (action === "advance") {
    const loopId = typeof body?.loopId === "string" ? body.loopId.trim() : "";
    const commandJobId = typeof body?.commandJobId === "string" ? body.commandJobId.trim() : undefined;
    const patchAppliedSummary = typeof body?.patchAppliedSummary === "string" ? body.patchAppliedSummary : undefined;
    if (!loopId) return NextResponse.json({ error: "loopId is required." }, { status: 400 });

    const loop = await advanceSelfHealLoop({
      userId: auth.user.id,
      loopId,
      commandJobId,
      patchAppliedSummary,
    });
    if (!loop) return NextResponse.json({ error: "Self-heal loop not found." }, { status: 404 });
    return NextResponse.json({ loop }, { headers: { "Cache-Control": "no-store" } });
  }

  let repoFullName = typeof body?.repoFullName === "string" ? body.repoFullName.trim() : "";
  if (!repoFullName) {
    const { data: conn } = await getSupabaseAdmin()
      .from("github_connections")
      .select("selected_repo")
      .eq("user_id", auth.user.id)
      .maybeSingle();
    repoFullName = typeof conn?.selected_repo === "string" ? conn.selected_repo.trim() : "";
  }

  const goal = typeof body?.goal === "string" ? body.goal.trim() : "";
  const branchName = typeof body?.branchName === "string" ? body.branchName.trim() : "main";
  const commandJobId = typeof body?.commandJobId === "string" ? body.commandJobId.trim() : undefined;
  const maxIterations = typeof body?.maxIterations === "number" ? body.maxIterations : undefined;

  if (!repoFullName || !goal) {
    return NextResponse.json({ error: "Repository name and repair goal are required." }, { status: 400 });
  }

  const loop = await startSelfHealLoop({
    userId: auth.user.id,
    repoFullName,
    branchName,
    goal,
    commandJobId,
    maxIterations,
  });

  if (!loop) return NextResponse.json({ error: "Could not start self-heal loop." }, { status: 500 });
  return NextResponse.json({ loop }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
