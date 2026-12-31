import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { githubApiHeaders, resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import {
  computeProgressHash,
  MAX_CHECKPOINT_RESUME_CYCLES,
  type CheckpointTaskType,
  type ExecutionCheckpoint,
} from "@/lib/checkpointSupervisor";
import { withKyvorixCoAuthor } from "./commitAttribution";

const CHECKPOINT_BRANCH = "kyvorix/checkpoints";
const CHECKPOINT_DIR = ".kyvorix-memory/checkpoints";
const CHECKPOINT_TTL_MS = 24 * 60 * 60 * 1000;
const FALLBACK_MAX_TOKEN_CHARS = 40_000;

function redactSecrets(content: string): string {
  return content
    .replace(/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, "[GitHub secret removed]")
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[GitHub secret removed]")
    .replace(/\b(?:sk|AIza)[-_A-Za-z0-9]{20,}\b/g, "[API secret removed]")
    .replace(/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g, "[Private key removed]");
}

function safeCheckpointId(id: string): string {
  return /^[a-zA-Z0-9_-]{4,80}$/.test(id) ? id : "";
}

function checkpointPath(checkpointId: string): string {
  return `${CHECKPOINT_DIR}/${checkpointId}.json`;
}

function signingSecret(): string | null {
  const secret =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.CRON_SECRET ||
    process.env.GITHUB_TOKEN_ENCRYPTION_KEY;
  return secret && secret.length >= 16 ? secret : null;
}

export function signCheckpointFallbackToken(
  checkpoint: ExecutionCheckpoint,
  ownerScope: string
): string | null {
  const secret = signingSecret();
  if (!secret) return null;
  const compact: ExecutionCheckpoint = {
    ...checkpoint,
    goalSummary: redactSecrets(checkpoint.goalSummary).slice(0, 1_500),
    completedWork: redactSecrets(checkpoint.completedWork).slice(0, 6_000),
    pendingSteps: checkpoint.pendingSteps.slice(0, 10).map((s) => redactSecrets(s).slice(0, 400)),
    partialOutputTail: redactSecrets(checkpoint.partialOutputTail).slice(-3_000),
  };
  const encoded = Buffer.from(JSON.stringify({ ownerScope, checkpoint: compact }), "utf-8").toString("base64url");
  if (encoded.length > FALLBACK_MAX_TOKEN_CHARS) return null;
  const sig = createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyCheckpointFallbackToken(
  token: unknown,
  ownerScope: string
): ExecutionCheckpoint | null {
  if (typeof token !== "string" || token.length > FALLBACK_MAX_TOKEN_CHARS) return null;
  const secret = signingSecret();
  if (!secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, suppliedSig] = parts;
  if (!encoded || !suppliedSig) return null;
  try {
    const expected = createHmac("sha256", secret).update(encoded).digest();
    const actual = Buffer.from(suppliedSig, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf-8")) as {
      ownerScope?: string;
      checkpoint?: ExecutionCheckpoint;
    };
    if (parsed.ownerScope !== ownerScope || !parsed.checkpoint) return null;
    const exp = Date.parse(parsed.checkpoint.expiresAt);
    if (!Number.isFinite(exp) || exp < Date.now()) return null;
    return parsed.checkpoint;
  } catch {
    return null;
  }
}

async function getGithubRepoConnection(userId: string): Promise<{ repo: string; token: string } | null> {
  try {
    const supabase = getSupabaseAdmin();
    const { data: connection } = await supabase
      .from("github_connections")
      .select("access_token, selected_repo, installation_id")
      .eq("user_id", userId)
      .maybeSingle();
    if (!connection?.access_token || !connection.selected_repo) return null;
    const credential = await resolveGithubConnectionCredential({
      installationId: connection.installation_id,
      encryptedOAuthToken: connection.access_token,
    });
    return credential
      ? { repo: connection.selected_repo as string, token: credential.token }
      : null;
  } catch {
    return null;
  }
}

/**
 * Ensures an isolated `kyvorix/checkpoints` branch exists so checkpoint commits
 * never pollute `main` or trigger production Vercel rebuilds. Returns the branch
 * name if available, or `null` to fall back to the repository's default branch.
 */
async function ensureCheckpointBranch(repo: string, token: string): Promise<string | null> {
  const headers = githubApiHeaders(token, true);
  try {
    const branchRefRes = await fetch(
      `https://api.github.com/repos/${repo}/git/ref/heads/${encodeURIComponent(CHECKPOINT_BRANCH)}`,
      { headers, cache: "no-store", signal: AbortSignal.timeout(3_500) }
    );
    if (branchRefRes.ok) return CHECKPOINT_BRANCH;
    if (branchRefRes.status !== 404) return null;

    const repoRes = await fetch(`https://api.github.com/repos/${repo}`, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(3_500),
    });
    if (!repoRes.ok) return null;
    const repoJson = await repoRes.json();
    const defaultBranch = typeof repoJson.default_branch === "string" ? repoJson.default_branch : "main";

    const baseRefRes = await fetch(
      `https://api.github.com/repos/${repo}/git/ref/heads/${encodeURIComponent(defaultBranch)}`,
      { headers, cache: "no-store", signal: AbortSignal.timeout(3_500) }
    );
    if (!baseRefRes.ok) return null;
    const baseRefJson = await baseRefRes.json();
    const baseSha = baseRefJson?.object?.sha;
    if (typeof baseSha !== "string" || !baseSha) return null;

    const createRes = await fetch(`https://api.github.com/repos/${repo}/git/refs`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ref: `refs/heads/${CHECKPOINT_BRANCH}`, sha: baseSha }),
      signal: AbortSignal.timeout(3_500),
    });
    if (createRes.ok || createRes.status === 422) return CHECKPOINT_BRANCH;
    return null;
  } catch {
    return null;
  }
}

async function readCheckpointFromGithub(
  repo: string,
  token: string,
  checkpointId: string
): Promise<ExecutionCheckpoint | null> {
  const headers = githubApiHeaders(token, true);
  const path = checkpointPath(checkpointId).split("/").map(encodeURIComponent).join("/");
  for (const branch of [CHECKPOINT_BRANCH, ""]) {
    const query = branch ? `?ref=${encodeURIComponent(branch)}` : "";
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/contents/${path}${query}`, {
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(4_500),
      });
      if (res.status === 404) continue;
      if (!res.ok) continue;
      const json = await res.json();
      if (typeof json.content !== "string" || json.encoding !== "base64") continue;
      const parsed = JSON.parse(Buffer.from(json.content, "base64").toString("utf-8")) as ExecutionCheckpoint;
      if (parsed && parsed.schemaVersion === 1 && parsed.checkpointId === checkpointId) {
        return parsed;
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function writeCheckpointToGithub(
  repo: string,
  token: string,
  checkpoint: ExecutionCheckpoint
): Promise<boolean> {
  const headers = githubApiHeaders(token, true);
  const branch = await ensureCheckpointBranch(repo, token);
  const path = checkpointPath(checkpoint.checkpointId).split("/").map(encodeURIComponent).join("/");
  const refQuery = branch ? `?ref=${encodeURIComponent(branch)}` : "";
  const url = `https://api.github.com/repos/${repo}/contents/${path}`;

  let sha: string | undefined;
  try {
    const existing = await fetch(`${url}${refQuery}`, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(3_500),
    });
    if (existing.ok) {
      const json = await existing.json();
      sha = typeof json.sha === "string" ? json.sha : undefined;
    }
  } catch {
    // Proceed without sha for new file creation.
  }

  const sanitized: ExecutionCheckpoint = {
    ...checkpoint,
    goalSummary: redactSecrets(checkpoint.goalSummary).slice(0, 2_500),
    completedWork: redactSecrets(checkpoint.completedWork).slice(0, 18_000),
    pendingSteps: checkpoint.pendingSteps.slice(0, 20).map((item) => redactSecrets(item).slice(0, 600)),
    partialOutputTail: redactSecrets(checkpoint.partialOutputTail).slice(-4_000),
  };

  try {
    const writeRes = await fetch(url, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        message: withKyvorixCoAuthor(`kyvorix: save execution checkpoint ${checkpoint.checkpointId.slice(0, 12)} (cycle ${checkpoint.cycle})`),
        content: Buffer.from(JSON.stringify(sanitized, null, 2) + "\n", "utf-8").toString("base64"),
        ...(branch ? { branch } : {}),
        ...(sha ? { sha } : {}),
      }),
      signal: AbortSignal.timeout(5_000),
    });
    return writeRes.ok;
  } catch {
    return false;
  }
}

async function persistFallbackCheckpointToken(input: {
  checkpointId: string;
  ownerScope: string;
  fallbackToken: string;
  expiresAt: string;
}): Promise<boolean> {
  try {
    const { error } = await getSupabaseAdmin().from("kyvorix_checkpoint_fallbacks").upsert({
      checkpoint_id: input.checkpointId,
      owner_scope: input.ownerScope,
      fallback_token: input.fallbackToken,
      expires_at: input.expiresAt,
    }, { onConflict: "checkpoint_id,owner_scope" });
    return !error;
  } catch {
    return false;
  }
}

async function deletePersistedFallbackCheckpointToken(checkpointId: string, ownerScope: string): Promise<boolean> {
  try {
    const { error } = await getSupabaseAdmin()
      .from("kyvorix_checkpoint_fallbacks")
      .delete()
      .eq("checkpoint_id", checkpointId)
      .eq("owner_scope", ownerScope);
    return !error;
  } catch {
    return false;
  }
}

async function loadPersistedFallbackCheckpointToken(checkpointId: string, ownerScope: string): Promise<string | null> {
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("kyvorix_checkpoint_fallbacks")
      .select("fallback_token,expires_at")
      .eq("checkpoint_id", checkpointId)
      .eq("owner_scope", ownerScope)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (error || typeof data?.fallback_token !== "string") return null;
    return data.fallback_token;
  } catch {
    return null;
  }
}

export async function saveExecutionCheckpoint(input: {
  userId?: string;
  ownerScope: string;
  checkpoint: ExecutionCheckpoint;
}): Promise<{ savedToGithub: boolean; fallbackToken?: string }> {
  const cleanId = safeCheckpointId(input.checkpoint.checkpointId);
  if (!cleanId) throw new Error("Invalid checkpoint identifier.");

  let savedToGithub = false;
  if (input.userId) {
    const conn = await getGithubRepoConnection(input.userId);
    if (conn) {
      savedToGithub = await writeCheckpointToGithub(conn.repo, conn.token, input.checkpoint);
    }
  }

  // A successful GitHub save becomes the canonical checkpoint. Remove any older
  // database fallback so a later GitHub read failure cannot resume stale context.
  if (savedToGithub) {
    const removed = await deletePersistedFallbackCheckpointToken(cleanId, input.ownerScope);
    if (removed) return { savedToGithub: true };

    // If cleanup is temporarily unavailable, refresh the fallback with this exact
    // checkpoint rather than leaving an older cycle available for resume.
    const refreshedToken = signCheckpointFallbackToken(input.checkpoint, input.ownerScope);
    if (refreshedToken) {
      await persistFallbackCheckpointToken({
        checkpointId: cleanId,
        ownerScope: input.ownerScope,
        fallbackToken: refreshedToken,
        expiresAt: input.checkpoint.expiresAt,
      });
    }
    return { savedToGithub: true };
  }

  // GitHub was unavailable: persist and return the compact signed fallback token.
  const fallbackToken = signCheckpointFallbackToken(input.checkpoint, input.ownerScope) ?? undefined;
  if (fallbackToken) {
    await persistFallbackCheckpointToken({
      checkpointId: cleanId,
      ownerScope: input.ownerScope,
      fallbackToken,
      expiresAt: input.checkpoint.expiresAt,
    });
  }

  return { savedToGithub: false, fallbackToken };
}

export async function loadExecutionCheckpoint(input: {
  userId?: string;
  ownerScope: string;
  checkpointId: string;
  fallbackToken?: string;
}): Promise<ExecutionCheckpoint | null> {
  const cleanId = safeCheckpointId(input.checkpointId);
  if (!cleanId) return null;

  if (input.userId) {
    const conn = await getGithubRepoConnection(input.userId);
    if (conn) {
      const fromGithub = await readCheckpointFromGithub(conn.repo, conn.token, cleanId);
      if (fromGithub) {
        const exp = Date.parse(fromGithub.expiresAt);
        if (!Number.isFinite(exp) || exp >= Date.now()) {
          return fromGithub;
        }
      }
    }
  }

  const fallbackToken = input.fallbackToken ?? await loadPersistedFallbackCheckpointToken(cleanId, input.ownerScope);
  if (fallbackToken) {
    const fromFallback = verifyCheckpointFallbackToken(fallbackToken, input.ownerScope);
    if (fromFallback && fromFallback.checkpointId === cleanId) {
      return fromFallback;
    }
  }

  return null;
}

export async function summarizeExecutionCheckpoint(input: {
  checkpointId?: string;
  taskType: CheckpointTaskType;
  cycle: number;
  goalSummary: string;
  partialOutput: string;
  toolContextSummary?: string;
  usedTools?: string[];
  openRouterApiKey?: string;
  geminiApiKey?: string;
  groqApiKey?: string;
  timeoutMs?: number;
}): Promise<ExecutionCheckpoint> {
  const checkpointId = input.checkpointId && safeCheckpointId(input.checkpointId)
    ? input.checkpointId
    : `ckpt_${randomUUID().replace(/-/g, "").slice(0, 20)}`;

  const partialOutputTail = redactSecrets(input.partialOutput).slice(-2_500);
  const fallbackCompleted = redactSecrets(
    [
      input.toolContextSummary ? `Verified tool context:\n${input.toolContextSummary.slice(0, 4_000)}` : "",
      input.partialOutput ? `Streamed output so far (${input.partialOutput.length} chars). Tail:\n${partialOutputTail}` : "",
    ]
      .filter(Boolean)
      .join("\n\n")
  ).slice(0, 8_000) || "Initial execution phase completed.";

  let goalSummary = redactSecrets(input.goalSummary).slice(0, 1_500);
  let completedWork = fallbackCompleted;
  let pendingSteps = ["Continue seamlessly from partialOutputTail and complete all remaining deliverables."];

  const budgetMs = Math.max(0, Math.min(9_000, input.timeoutMs ?? 8_000));
  if (budgetMs >= 3_000 && (input.openRouterApiKey || input.geminiApiKey || input.groqApiKey)) {
    const prompt = [
      "Create a compact JSON execution checkpoint so the next 300-second invocation can seamlessly resume without repeating work.",
      `User Goal: ${goalSummary}`,
      input.toolContextSummary ? `Tool Results Collected:\n${redactSecrets(input.toolContextSummary).slice(0, 3_500)}` : "",
      `Output Already Sent to User (last 2,500 chars):\n${partialOutputTail || "(None yet)"}`,
      'Return ONLY valid JSON with keys: "goalSummary" (string), "completedWork" (concise summary of verified facts/work done so far), "pendingSteps" (array of 1-5 concise remaining steps).',
    ]
      .filter(Boolean)
      .join("\n\n");

    try {
      let rawText = "";
      if (input.openRouterApiKey) {
        const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${input.openRouterApiKey}`,
            "X-Title": "KYVORIX AI Checkpoint",
          },
          body: JSON.stringify({
            model: "openrouter/free",
            temperature: 0.1,
            max_tokens: 700,
            messages: [{ role: "user", content: prompt }],
          }),
          signal: AbortSignal.timeout(budgetMs),
        });
        if (res.ok) {
          const json = await res.json();
          rawText = json?.choices?.[0]?.message?.content ?? "";
        }
      } else if (input.geminiApiKey) {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(input.geminiApiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.1, maxOutputTokens: 700 },
            }),
            signal: AbortSignal.timeout(budgetMs),
          }
        );
        if (res.ok) {
          const json = await res.json();
          rawText = json?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
        }
      } else if (input.groqApiKey) {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${input.groqApiKey}`,
          },
          body: JSON.stringify({
            model: "llama-3.3-70b-versatile",
            temperature: 0.1,
            max_completion_tokens: 700,
            messages: [{ role: "user", content: prompt }],
          }),
          signal: AbortSignal.timeout(budgetMs),
        });
        if (res.ok) {
          const json = await res.json();
          rawText = json?.choices?.[0]?.message?.content ?? "";
        }
      }

      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as {
          goalSummary?: unknown;
          completedWork?: unknown;
          pendingSteps?: unknown;
        };
        if (typeof parsed.goalSummary === "string" && parsed.goalSummary.trim()) {
          goalSummary = redactSecrets(parsed.goalSummary.trim()).slice(0, 1_500);
        }
        if (typeof parsed.completedWork === "string" && parsed.completedWork.trim()) {
          completedWork = redactSecrets(parsed.completedWork.trim()).slice(0, 10_000);
        }
        if (Array.isArray(parsed.pendingSteps)) {
          const cleaned = parsed.pendingSteps
            .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
            .map((item) => redactSecrets(item.trim()).slice(0, 500))
            .slice(0, 10);
          if (cleaned.length > 0) pendingSteps = cleaned;
        }
      }
    } catch {
      // Deterministic fallback above is already populated.
    }
  }

  const now = Date.now();
  return {
    schemaVersion: 1,
    checkpointId,
    taskType: input.taskType,
    cycle: input.cycle,
    maxCycles: MAX_CHECKPOINT_RESUME_CYCLES,
    goalSummary,
    completedWork,
    pendingSteps,
    partialOutputTail,
    progressHash: computeProgressHash(completedWork, partialOutputTail, pendingSteps),
    ...(input.usedTools?.length ? { usedTools: input.usedTools.slice(0, 20) } : {}),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + CHECKPOINT_TTL_MS).toISOString(),
  };
}

export function buildCheckpointResumePrompt(checkpoint: ExecutionCheckpoint): string {
  return [
    `\n\n===== SEAMLESS EXECUTION CHECKPOINT (CYCLE ${checkpoint.cycle + 1} OF ${checkpoint.maxCycles}) =====`,
    `Original Goal: ${checkpoint.goalSummary}`,
    `Work Completed in Earlier Cycles:\n${checkpoint.completedWork}`,
    `Remaining Steps:\n${checkpoint.pendingSteps.map((s, idx) => `${idx + 1}. ${s}`).join("\n")}`,
    checkpoint.partialOutputTail
      ? `Exact Tail Already Delivered to User (DO NOT repeat this or earlier headings; continue directly from the next character/line):\n${checkpoint.partialOutputTail}`
      : "No visible answer text was streamed yet; write the full answer now using the completed work above.",
    "STRICT CONTINUATION RULE: Continue seamlessly from the exact point where the previous invocation checkpointed. Do not apologize, do not mention checkpoints or timeouts, and do not repeat previously streamed prose or code.",
    "===== END EXECUTION CHECKPOINT =====",
  ].join("\n\n");
}
