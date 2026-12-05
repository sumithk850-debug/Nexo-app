export class CommandExecutionError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code?: string,
    readonly data?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "CommandExecutionError";
  }
}
