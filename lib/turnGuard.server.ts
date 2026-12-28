import "server-only";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { leaseProgress, readLease } from "@/lib/turnGuard";

export async function readTurnRow(chatId: string, messageId: string): Promise<{ progress: unknown } | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("messages").select("progress").eq("id", messageId).eq("chat_id", chatId).maybeSingle();
  if (error || !data) return null;
  return { progress: (data as { progress?: unknown }).progress };
}

/** Writes only while the lease is still the one that was read, so two takers cannot both win. */
export async function swapLease(
  chatId: string,
  messageId: string,
  expected: { owner: string; beat: number },
  progress: Record<string, unknown>
): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin()
    .from("messages")
    .update({ progress } as never)
    .eq("id", messageId)
    .eq("chat_id", chatId)
    .eq("progress->turn->>owner", expected.owner)
    .eq("progress->turn->>beat", String(expected.beat))
    .select("id");
  return !error && Array.isArray(data) && data.length > 0;
}

/**
 * Called by /api/chat before it answers into a placeholder. False means the server already took this turn over
 * (the browser was silent too long), so this request must not write a second answer.
 */
export async function claimTurnForChat(chatId: string, messageId: string, runId: string | null, lang: "en" | "si"): Promise<boolean> {
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const lease = readLease((await readTurnRow(chatId, messageId))?.progress);
      if (!lease) return true;
      if (lease.owner === "server" && lease.runId !== runId) return false;
      const { turn: _turn, ...claimed } = leaseProgress(lang, lease);
      if (await swapLease(chatId, messageId, lease, claimed)) return true;
    }
    return false;
  } catch {
    return true;
  }
}
