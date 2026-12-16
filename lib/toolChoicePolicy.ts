// KYVORIX AI — when may the very first model request be forced to call a tool?
// Pure and dependency-light so it can be verified directly.
//
// Ordinary tool selection is semantic and model-led. Only a confirmed command flow
// is forced, because its next operation is constrained by the server-side approval/status protocol.


export interface ToolChoiceContext {
  commandIntent?: boolean;
  approvingPending?: boolean;
}

/** True when the first provider request must call a tool; false lets the model decide (and answer without one). */
export function shouldForceFirstTool(message: string, context: ToolChoiceContext = {}): boolean {
  if (context.commandIntent || context.approvingPending) return true;
  void message;
  return false;
}
