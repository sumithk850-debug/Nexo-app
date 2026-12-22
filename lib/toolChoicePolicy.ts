// KYVORIX AI — when may the very first model request be forced to call a tool?
// Pure and dependency-light so it can be verified directly.
//
// Tool selection is the model's decision. The only forced call is the answer to a pending approval,
// because its next operation is constrained by the server-side approval/status protocol.

export interface ToolChoiceContext {
  approvingPending?: boolean;
}

/** True when the first provider request must call a tool; false lets the model decide (and answer without one). */
export function shouldForceFirstTool(context: ToolChoiceContext = {}): boolean {
  return Boolean(context.approvingPending);
}
