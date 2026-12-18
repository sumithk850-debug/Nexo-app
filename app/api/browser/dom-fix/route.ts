import { NextRequest, NextResponse } from "next/server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import { extractDomSearchTerms, formatDomFixPrompt, sanitizeDomFixCapture } from "@/lib/browserDomFix";
import { loadRelevantPlaybooksContext } from "@/lib/repoPlaybooks.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function findMatchingRepoFiles(
  repoFullName: string,
  accessToken: string,
  terms: string[],
): Promise<string[]> {
  if (!repoFullName || !accessToken || terms.length === 0) return [];
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: "application/vnd.github+json",
  };
  try {
    const repoRes = await fetch(`https://api.github.com/repos/${repoFullName}`, {
      headers,
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    if (!repoRes.ok) return [];
    const repoJson = (await repoRes.json().catch(() => null)) as { default_branch?: string } | null;
    const branch = repoJson?.default_branch || "main";

    const treeRes = await fetch(
      `https://api.github.com/repos/${repoFullName}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      { headers, signal: AbortSignal.timeout(10_000), cache: "no-store" },
    );
    if (!treeRes.ok) return [];
    const treeJson = (await treeRes.json().catch(() => null)) as { tree?: Array<{ path?: string; type?: string }> } | null;
    if (!Array.isArray(treeJson?.tree)) return [];

    const codeFiles = treeJson.tree
      .filter((entry) => entry.type === "blob" && typeof entry.path === "string" && /\.(tsx|ts|jsx|js|css|scss|html)$/i.test(entry.path))
      .map((entry) => entry.path as string);

    const scored = codeFiles
      .map((filePath) => {
        const lower = filePath.toLowerCase();
        let score = 0;
        for (const term of terms) {
          if (lower.includes(term.toLowerCase())) score += term.length >= 5 ? 4 : 2;
        }
        if (/^(app|src\/app|components|src\/components)\//.test(lower)) score += 1;
        return { filePath, score };
      })
      .filter((item) => item.score > 1)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((item) => item.filePath);

    return scored;
  } catch {
    return [];
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;

  let body: Record<string, unknown> | null = null;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid DOM capture payload." }, { status: 400 });
  }

  const capture = sanitizeDomFixCapture(body?.capture);
  if (!capture) {
    return NextResponse.json({ error: "Could not parse a valid DOM capture." }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const { data: conn } = await admin
    .from("github_connections")
    .select("access_token,selected_repo,installation_id")
    .eq("user_id", auth.user.id)
    .maybeSingle();

  const repoFullName =
    typeof body?.repoFullName === "string" && body.repoFullName.trim()
      ? body.repoFullName.trim()
      : typeof conn?.selected_repo === "string"
        ? conn.selected_repo.trim()
        : "";

  const searchTerms = extractDomSearchTerms(capture);
  let candidateFiles: string[] = [];

  if (repoFullName && conn) {
    const cred = await resolveGithubConnectionCredential({
      installationId: conn.installation_id,
      encryptedOAuthToken: conn.access_token,
    });
    if (cred?.token) {
      candidateFiles = await findMatchingRepoFiles(repoFullName, cred.token, searchTerms);
    }
  }

  const playbooks = await loadRelevantPlaybooksContext({
    userId: auth.user.id,
    query: `${capture.tagName} ${capture.componentHints.join(" ")} ${searchTerms.join(" ")} ${capture.consoleErrors.join(" ")}`,
    repoFullName: repoFullName || null,
  });

  const formattedPrompt = formatDomFixPrompt(capture, candidateFiles);
  return NextResponse.json(
    {
      ok: true,
      repoFullName: repoFullName || null,
      candidateFiles,
      searchTerms,
      formattedPrompt,
      matchedPlaybooksCount: playbooks.matchedIds.length,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
