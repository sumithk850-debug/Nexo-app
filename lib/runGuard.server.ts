import "server-only";
import { askRouterModel } from "@/lib/intentRouter.server";
import { RUN_GUARD_PROMPT, buildRunGuardInput, parseRunGuardVerdict } from "@/lib/runGuard";

/**
 * Judged by a model from meaning, in any language: does this turn require something to actually be run?
 * False when no judge answers, so a provider outage never blocks an ordinary reply.
 */
export async function turnRequiresRun(input: { previousReply: string; message: string; draft: string; signal?: AbortSignal }): Promise<boolean> {
  return parseRunGuardVerdict(await askRouterModel(RUN_GUARD_PROMPT, buildRunGuardInput(input), input.signal));
}
