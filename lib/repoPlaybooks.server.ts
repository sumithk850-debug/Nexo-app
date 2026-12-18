import "server-only";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import {
  computeUpdatedPlaybookConfidence,
  formatPlaybooksContext,
  normalizePlaybookSymptomKey,
  rankPlaybooksForPrompt,
  tokenizePlaybookText,
  type PlaybookSourceKind,
  type RepoPlaybookRecord,
} from "@/lib/repoPlaybooks";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

interface DbPlaybookRow {
  id: string;
  user_id: string;
  repo_full_name: string;
  symptom_hash: string;
  title: string;
  symptom: string;
  root_cause: string;
  verified_fix: string;
  prevention_rule: string;
  tags: string[] | null;
  confidence: number | string;
  success_count: number;
  failure_count: number;
  source_kind: PlaybookSourceKind;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapRow(row: DbPlaybookRow): RepoPlaybookRecord {
  return {
    id: row.id,
    userId: row.user_id,
    repoFullName: row.repo_full_name,
    symptomHash: row.symptom_hash,
    title: row.title,
    symptom: row.symptom,
    rootCause: row.root_cause,
    verifiedFix: row.verified_fix,
    preventionRule: row.prevention_rule,
    tags: Array.isArray(row.tags) ? row.tags : [],
    confidence: Number(row.confidence) || 0.72,
    successCount: row.success_count ?? 1,
    failureCount: row.failure_count ?? 0,
    sourceKind: row.source_kind ?? "manual",
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listRepoPlaybooks(userId: string, repoFullName?: string | null): Promise<RepoPlaybookRecord[]> {
  try {
    const admin = getSupabaseAdmin();
    let query = admin
      .from("repo_playbooks")
      .select("*")
      .eq("user_id", userId)
      .order("confidence", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(80);
    if (repoFullName && repoFullName.trim()) {
      query = query.in("repo_full_name", [repoFullName.trim(), "global"]);
    }
    const { data, error } = await query;
    if (error || !Array.isArray(data)) return [];
    return (data as DbPlaybookRow[]).map(mapRow);
  } catch {
    return [];
  }
}

export async function loadRelevantPlaybooksContext(input: {
  userId?: string;
  query?: string;
  repoFullName?: string | null;
}): Promise<{ block: string; matchedIds: string[] }> {
  if (!input.userId || !input.query?.trim()) return { block: "", matchedIds: [] };
  const all = await listRepoPlaybooks(input.userId, input.repoFullName);
  const ranked = rankPlaybooksForPrompt(all, input.query, input.repoFullName, 4);
  if (ranked.length === 0) return { block: "", matchedIds: [] };
  const block = formatPlaybooksContext(ranked);
  const matchedIds = ranked.map((r) => r.id);

  // Touch last_used_at asynchronously without blocking request latency.
  try {
    const admin = getSupabaseAdmin();
    void admin
      .from("repo_playbooks")
      .update({ last_used_at: new Date().toISOString() })
      .in("id", matchedIds)
      .eq("user_id", input.userId);
  } catch {
    // Non-critical telemetry update.
  }

  return { block: block ? `\n\n${block}` : "", matchedIds };
}

export async function upsertRepoPlaybook(input: {
  userId: string;
  repoFullName?: string | null;
  title: string;
  symptom: string;
  rootCause: string;
  verifiedFix: string;
  preventionRule: string;
  tags?: string[];
  sourceKind: PlaybookSourceKind;
}): Promise<RepoPlaybookRecord | null> {
  const repoFullName = (input.repoFullName ?? "").trim() || "global";
  const title = input.title.trim().slice(0, 180);
  const symptom = input.symptom.trim().slice(0, 2000);
  const rootCause = input.rootCause.trim().slice(0, 2000);
  const verifiedFix = input.verifiedFix.trim().slice(0, 2500);
  const preventionRule = input.preventionRule.trim().slice(0, 1000);
  if (!title || !symptom || !rootCause || !verifiedFix || !preventionRule) return null;

  const symptomHash = normalizePlaybookSymptomKey(repoFullName, symptom);
  const tags = [
    ...new Set([
      ...(input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean),
      ...tokenizePlaybookText(`${title} ${symptom}`).slice(0, 6),
    ]),
  ].slice(0, 10);

  try {
    const admin = getSupabaseAdmin();
    const { data: existing } = await admin
      .from("repo_playbooks")
      .select("*")
      .eq("user_id", input.userId)
      .eq("repo_full_name", repoFullName)
      .eq("symptom_hash", symptomHash)
      .maybeSingle();

    if (existing) {
      const row = existing as DbPlaybookRow;
      const updated = computeUpdatedPlaybookConfidence(Number(row.confidence), row.success_count, row.failure_count, true);
      const { data: saved, error } = await admin
        .from("repo_playbooks")
        .update({
          title,
          root_cause: rootCause,
          verified_fix: verifiedFix,
          prevention_rule: preventionRule,
          tags,
          confidence: updated.confidence,
          success_count: updated.successCount,
          source_kind: input.sourceKind,
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id)
        .eq("user_id", input.userId)
        .select("*")
        .single();
      return !error && saved ? mapRow(saved as DbPlaybookRow) : null;
    }

    const { data: created, error } = await admin
      .from("repo_playbooks")
      .insert({
        user_id: input.userId,
        repo_full_name: repoFullName,
        symptom_hash: symptomHash,
        title,
        symptom,
        root_cause: rootCause,
        verified_fix: verifiedFix,
        prevention_rule: preventionRule,
        tags,
        confidence: 0.74,
        success_count: 1,
        failure_count: 0,
        source_kind: input.sourceKind,
      })
      .select("*")
      .single();
    return !error && created ? mapRow(created as DbPlaybookRow) : null;
  } catch {
    return null;
  }
}

export async function recordPlaybookOutcome(userId: string, playbookId: string, helped: boolean): Promise<RepoPlaybookRecord | null> {
  try {
    const admin = getSupabaseAdmin();
    const { data: existing, error: readErr } = await admin
      .from("repo_playbooks")
      .select("*")
      .eq("id", playbookId)
      .eq("user_id", userId)
      .maybeSingle();
    if (readErr || !existing) return null;
    const row = existing as DbPlaybookRow;
    const next = computeUpdatedPlaybookConfidence(Number(row.confidence), row.success_count, row.failure_count, helped);
    const { data: updated, error } = await admin
      .from("repo_playbooks")
      .update({
        confidence: next.confidence,
        success_count: next.successCount,
        failure_count: next.failureCount,
        last_used_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", playbookId)
      .eq("user_id", userId)
      .select("*")
      .single();
    return !error && updated ? mapRow(updated as DbPlaybookRow) : null;
  } catch {
    return null;
  }
}

export async function deleteRepoPlaybook(userId: string, playbookId: string): Promise<boolean> {
  try {
    const admin = getSupabaseAdmin();
    const { error } = await admin
      .from("repo_playbooks")
      .delete()
      .eq("id", playbookId)
      .eq("user_id", userId);
    return !error;
  } catch {
    return false;
  }
}

export async function distillAndStorePlaybook(input: {
  userId: string;
  repoFullName?: string | null;
  sourceKind: PlaybookSourceKind;
  problemText: string;
  resolutionText: string;
}): Promise<RepoPlaybookRecord | null> {
  const problem = input.problemText.trim();
  const resolution = input.resolutionText.trim();
  if (problem.length < 15 || resolution.length < 20) return null;

  const geminiKey = process.env.GEMINI_API_KEY;
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  const system = [
    "Extract ONE reusable engineering lesson (Playbook) from this problem and verified fix.",
    "Return ONLY JSON with keys: title, symptom, root_cause, verified_fix, prevention_rule, tags (array of max 5 short lowercase strings).",
    "Keep each field concise, factual, and grounded only in the provided text.",
  ].join(" ");
  const prompt = `Repository: ${input.repoFullName || "global"}\n\nProblem / Failure:\n${problem.slice(0, 2200)}\n\nResolution / Fix:\n${resolution.slice(0, 2500)}`;

  let parsed: Record<string, unknown> | null = null;
  try {
    if (geminiKey) {
      const res = await fetch(`${GEMINI_API_BASE}/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(geminiKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.1, maxOutputTokens: 450, thinkingConfig: { thinkingBudget: 0 } },
        }),
        signal: AbortSignal.timeout(9_000),
        cache: "no-store",
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        const text = (json?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p?.text ?? "").join("");
        const m = text.match(/\{[\s\S]*\}/);
        if (m) parsed = JSON.parse(m[0]) as Record<string, unknown>;
      }
    } else if (openRouterKey) {
      const res = await fetch(OPENROUTER_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${openRouterKey}` },
        body: JSON.stringify({
          model: "openrouter/free",
          temperature: 0.1,
          max_tokens: 450,
          messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
        }),
        signal: AbortSignal.timeout(9_000),
        cache: "no-store",
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        const text = typeof json?.choices?.[0]?.message?.content === "string" ? json.choices[0].message.content : "";
        const m = text.match(/\{[\s\S]*\}/);
        if (m) parsed = JSON.parse(m[0]) as Record<string, unknown>;
      }
    }
  } catch {
    // Fall back to deterministic extraction below.
  }

  const title = typeof parsed?.title === "string" && parsed.title.trim().length >= 4
    ? parsed.title.trim()
    : `Fix: ${problem.split(/\r?\n/)[0].slice(0, 90)}`;
  const symptom = typeof parsed?.symptom === "string" && parsed.symptom.trim().length >= 4
    ? parsed.symptom.trim()
    : problem.slice(0, 400);
  const rootCause = typeof parsed?.root_cause === "string" && parsed.root_cause.trim().length >= 4
    ? parsed.root_cause.trim()
    : `Observed during ${input.sourceKind} execution: ${problem.slice(0, 300)}`;
  const verifiedFix = typeof parsed?.verified_fix === "string" && parsed.verified_fix.trim().length >= 4
    ? parsed.verified_fix.trim()
    : resolution.slice(0, 600);
  const preventionRule = typeof parsed?.prevention_rule === "string" && parsed.prevention_rule.trim().length >= 4
    ? parsed.prevention_rule.trim()
    : `Verify ${verifiedFix.slice(0, 220)} before finalizing changes.`;
  const tags = Array.isArray(parsed?.tags)
    ? parsed.tags.filter((t): t is string => typeof t === "string")
    : [];

  return upsertRepoPlaybook({
    userId: input.userId,
    repoFullName: input.repoFullName,
    title,
    symptom,
    rootCause,
    verifiedFix,
    preventionRule,
    tags,
    sourceKind: input.sourceKind,
  });
}
