import "server-only";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";

export type SubAgentControlAction = "steer" | "skip" | "reprioritize";

export interface SubAgentControlDirective {
  id: number;
  runId: string;
  subAgentId: string;
  action: SubAgentControlAction;
  instruction: string;
  createdAt: string;
}

const memoryQueue = new Map<string, SubAgentControlDirective[]>();
let memorySeq = 1;

export async function enqueueSubAgentControl(input: {
  runId: string;
  sessionId: string;
  userId?: string;
  subAgentId: string;
  action: SubAgentControlAction;
  instruction?: string;
}): Promise<SubAgentControlDirective | null> {
  const runId = input.runId.trim().slice(0, 120);
  const subAgentId = input.subAgentId.trim().slice(0, 80);
  const instruction = (input.instruction ?? "").trim().slice(0, 1500);
  if (!runId || !subAgentId) return null;

  const fallbackDirective: SubAgentControlDirective = {
    id: memorySeq++,
    runId,
    subAgentId,
    action: input.action,
    instruction,
    createdAt: new Date().toISOString(),
  };

  const list = memoryQueue.get(runId) ?? [];
  list.push(fallbackDirective);
  memoryQueue.set(runId, list.slice(-20));

  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("subagent_run_controls")
      .insert({
        run_id: runId,
        user_id: input.userId ?? null,
        session_id: input.sessionId.slice(0, 120),
        subagent_id: subAgentId,
        action: input.action,
        instruction,
      })
      .select("id,run_id,subagent_id,action,instruction,created_at")
      .single();
    if (!error && data) {
      return {
        id: data.id,
        runId: data.run_id,
        subAgentId: data.subagent_id,
        action: data.action as SubAgentControlAction,
        instruction: data.instruction,
        createdAt: data.created_at,
      };
    }
  } catch {
    // In-memory queue already recorded the directive.
  }

  return fallbackDirective;
}

export async function consumeSubAgentControls(runId: string, subAgentId: string): Promise<SubAgentControlDirective[]> {
  if (!runId) return [];
  const collected: SubAgentControlDirective[] = [];

  const mem = memoryQueue.get(runId) ?? [];
  if (mem.length > 0) {
    const remaining: SubAgentControlDirective[] = [];
    for (const item of mem) {
      if (item.subAgentId === subAgentId || item.subAgentId === "*") collected.push(item);
      else remaining.push(item);
    }
    if (remaining.length > 0) memoryQueue.set(runId, remaining);
    else memoryQueue.delete(runId);
  }

  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("subagent_run_controls")
      .select("id,run_id,subagent_id,action,instruction,created_at")
      .eq("run_id", runId)
      .in("subagent_id", [subAgentId, "*"])
      .is("applied_at", null)
      .order("id", { ascending: true })
      .limit(10);

    if (!error && Array.isArray(data) && data.length > 0) {
      const ids = data.map((row) => row.id);
      await admin
        .from("subagent_run_controls")
        .update({ applied_at: new Date().toISOString() })
        .in("id", ids);

      for (const row of data) {
        if (!collected.some((c) => c.instruction === row.instruction && c.action === row.action)) {
          collected.push({
            id: row.id,
            runId: row.run_id,
            subAgentId: row.subagent_id,
            action: row.action as SubAgentControlAction,
            instruction: row.instruction,
            createdAt: row.created_at,
          });
        }
      }
    }
  } catch {
    // Best-effort DB sync.
  }

  return collected;
}
