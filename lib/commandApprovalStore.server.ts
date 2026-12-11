import "server-only";

import { randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { CommandExecutionError } from "@/lib/commandExecutionError";
import { classifyApprovalReply } from "@/lib/commandApproval";

/** How long the user has to answer the question the assistant asked in the chat. */
export const APPROVAL_TTL_MS = 20 * 60 * 1000;

type Admin = ReturnType<typeof getSupabaseAdmin>;

export interface ApprovalRequest {
  id: string;
  repo_full_name: string;
  target_ref: string | null;
  tasks: string[];
  command: string | null;
  push_branch: string | null;
  push_message: string | null;
  summary: string;
  created_at: string;
}

const COLUMNS = "id,repo_full_name,target_ref,tasks,command,push_branch,push_message,summary,created_at";

function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  return Boolean(error) && (error!.code === "42P01" || error!.code === "PGRST205" || /does not exist|schema cache/i.test(error!.message ?? ""));
}

export async function createApprovalRequest(admin: Admin, input: {
  userId: string;
  repo: string;
  targetRef: string;
  tasks: string[];
  command: string;
  pushBranch: string;
  pushMessage: string;
  summary: string;
}): Promise<string> {
  const id = randomUUID();
  const now = Date.now();
  // Only the request the user is being asked about may ever be confirmed: an older unanswered one
  // (for example proposed by text the model read on a webpage) is closed the moment a new one is made.
  await admin.from("command_approval_requests")
    .update({ consumed_at: new Date(now).toISOString() })
    .eq("user_id", input.userId)
    .is("consumed_at", null);
  const { error } = await admin.from("command_approval_requests").insert({
    id,
    user_id: input.userId,
    repo_full_name: input.repo,
    target_ref: input.targetRef || null,
    tasks: input.tasks,
    command: input.command || null,
    push_branch: input.pushBranch || null,
    push_message: input.pushMessage || null,
    summary: input.summary.slice(0, 2000),
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + APPROVAL_TTL_MS).toISOString(),
  });
  if (error) {
    console.error("[command-approval:create]", error.message);
    throw new CommandExecutionError(
      isMissingTable(error)
        ? "Chat-confirmed commands are not set up yet. The site owner must run migrations/021_command_runner_v3.sql in Supabase."
        : "Could not record the command for confirmation. Please try again.",
      503,
      isMissingTable(error) ? "approval_unavailable" : undefined,
    );
  }
  return id;
}

/** The latest unanswered request of this user, or null. Never throws. */
export async function getPendingApproval(userId: string): Promise<ApprovalRequest | null> {
  try {
    const { data } = await getSupabaseAdmin()
      .from("command_approval_requests")
      .select(COLUMNS)
      .eq("user_id", userId)
      .is("consumed_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return (data as ApprovalRequest | null) ?? null;
  } catch {
    return null;
  }
}

/** The user said no (or changed the subject with a refusal): the pending request can never run. */
export async function cancelPendingApprovals(userId: string): Promise<void> {
  try {
    await getSupabaseAdmin()
      .from("command_approval_requests")
      .update({ consumed_at: new Date().toISOString() })
      .eq("user_id", userId)
      .is("consumed_at", null);
  } catch {
    // Best effort: an uncancelled request still expires on its own.
  }
}

/**
 * Loads a request for execution and proves the user approved it: it must belong to this user,
 * be unused and unexpired, have been created in an EARLIER turn than the current one, and the
 * user's real latest message must be a clear "yes".
 */
export async function loadApprovedRequest(admin: Admin, input: {
  userId: string;
  approvalId: string;
  userMessage: string | undefined;
  turnStartedAt: number | undefined;
}): Promise<ApprovalRequest> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.approvalId)) {
    throw new CommandExecutionError("That approval reference is not valid. Ask the user again.", 400, "approval_invalid");
  }
  const { data, error } = await admin
    .from("command_approval_requests")
    .select(COLUMNS + ",expires_at,consumed_at")
    .eq("id", input.approvalId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (error) throw new CommandExecutionError("Could not verify the approval. Nothing was run.", 503);
  const row = data as (ApprovalRequest & { expires_at: string; consumed_at: string | null }) | null;
  if (!row) throw new CommandExecutionError("No pending command matches that approval. Propose the command again.", 404, "approval_not_found");
  if (row.consumed_at) throw new CommandExecutionError("That command was already used or cancelled. Propose it again if you still want it.", 409, "approval_used");
  if (Date.parse(row.expires_at) <= Date.now()) throw new CommandExecutionError("That confirmation expired. Propose the command again.", 409, "approval_expired");
  if (input.turnStartedAt === undefined || !(Date.parse(row.created_at) < input.turnStartedAt)) {
    throw new CommandExecutionError("The user has not answered yet. Show them the command and ask for permission first.", 409, "approval_not_confirmed");
  }
  if (classifyApprovalReply(input.userMessage) !== "approve") {
    throw new CommandExecutionError("The user's latest message is not a clear permission. Ask them again and wait for a clear yes.", 409, "approval_not_confirmed");
  }
  return row;
}

/** Marks the request used. Returns false when somebody else used it first. */
export async function consumeApproval(admin: Admin, userId: string, id: string): Promise<boolean> {
  const { data, error } = await admin
    .from("command_approval_requests")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .is("consumed_at", null)
    .select("id");
  return !error && Array.isArray(data) && data.length === 1;
}
