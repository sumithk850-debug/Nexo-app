import { createActionEvent, transitionAction, type ActionEvent, type ActionProvider } from "./actionEngine";

/**
 * Live tool-call cards.
 *
 * Every card goes planned -> calling -> checking result -> verified (or failed), and each step is
 * emitted at the moment it happens: "calling" BEFORE the provider is contacted and the final state
 * only AFTER the result has been read and checked. A card therefore stays in its running state
 * for exactly as long as the tool really runs, and the model's answer cannot start before it ends.
 *
 * Reporting is best-effort: a failing listener (a closed connection, a UI error) must never stop
 * or fail the tool itself, so every emit is guarded.
 */
export type LiveEmit = (event: ActionEvent) => void;

export function safeEmit(emit: LiveEmit | undefined, event: ActionEvent | null | undefined): void {
  if (!emit || !event) return;
  try {
    emit(event);
  } catch {
    // Live reporting is optional; the tool result is what matters.
  }
}

export interface LiveToolCall {
  event: ActionEvent;
}

export function startLiveToolCall(input: {
  emit: LiveEmit | undefined;
  id: string;
  provider: ActionProvider;
  operation: string;
  target: string;
}): LiveToolCall | null {
  if (!input.emit) return null;
  try {
    const running = transitionAction(createActionEvent({
      id: input.id,
      provider: input.provider,
      operation: input.operation,
      target: input.target,
      summary: "Calling " + input.operation + ".",
    }), "running");
    safeEmit(input.emit, running);
    return { event: running };
  } catch {
    return null;
  }
}

/** Emits "checking result" and then the terminal state, in the only order the action engine allows. */
export function finishLiveToolCall(input: {
  emit: LiveEmit | undefined;
  call: LiveToolCall | null;
  failed: boolean;
  needsApproval?: boolean;
  summary: string;
  details?: Record<string, string | number | boolean | null>;
}): void {
  const { emit, call } = input;
  if (!emit || !call) return;
  try {
    if (input.needsApproval) {
      safeEmit(emit, transitionAction(call.event, "needs_approval", { phase: "needs_approval", summary: "Waiting for your chat reply: " + input.summary, ...(input.details ? { details: input.details } : {}) }));
      return;
    }
    if (input.failed) {
      safeEmit(emit, transitionAction(call.event, "failed", { phase: "failed", summary: input.summary, verification: "none", ...(input.details ? { details: input.details } : {}) }));
      return;
    }
    const verifying = transitionAction(call.event, "verifying", { phase: "succeeded", summary: "Provider responded; checking the result.", verification: "provider_acknowledged" });
    safeEmit(emit, verifying);
    safeEmit(emit, transitionAction(verifying, "succeeded", { phase: "succeeded", summary: input.summary, verification: "result_checked", ...(input.details ? { details: input.details } : {}) }));
  } catch {
    // An impossible transition must not leave the card spinning: close it as failed.
    try {
      safeEmit(emit, transitionAction(call.event, "failed", { phase: "failed", summary: "The tool result could not be confirmed.", verification: "none" }));
    } catch { /* already terminal */ }
  }
}
