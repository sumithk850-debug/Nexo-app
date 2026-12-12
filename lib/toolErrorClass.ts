// KYVORIX AI — tell the user (and the model) WHY a connected-service call failed, without leaking provider text.
// 401 = the connection expired or was revoked -> reconnect. 403 = connected, but this resource/scope is not allowed.
// Pure and dependency-free so it can be verified directly.

export type ToolFailureCode = "reconnect_required" | "permission_denied" | "rate_limited" | "not_found" | "timeout" | "provider_unavailable";

export interface ToolFailure { code: ToolFailureCode; message: string }

function statusOf(error: unknown): number | null {
  if (error && typeof error === "object") {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number" && status >= 100 && status < 600) return status;
  }
  return null;
}

export function classifyToolFailure(error: unknown): ToolFailure | null {
  const status = statusOf(error);
  const text = error instanceof Error ? error.message : "";
  if (status === 401 || /\b401\b|unauthori[sz]ed|token (?:expired|revoked|invalid)|bad credentials/i.test(text)) {
    return { code: "reconnect_required", message: "The connection was rejected by the provider (expired or revoked). Ask the user to reconnect this integration in Settings; nothing was changed." };
  }
  if (status === 403 || /\b403\b|forbidden|insufficient (?:permission|scope)|resource not accessible/i.test(text)) {
    return { code: "permission_denied", message: "The integration is connected but is not allowed to read this resource (missing permission or scope). Say so plainly; reconnecting with broader access may be needed." };
  }
  if (status === 429 || /\b429\b|rate limit|too many requests/i.test(text)) {
    return { code: "rate_limited", message: "The provider is rate limiting requests right now. Tell the user to try again in a minute." };
  }
  if (status === 404) return { code: "not_found", message: "The provider reports that this project, table or resource does not exist or is not visible to this connection." };
  if (/timed? ?out|aborted|timeout/i.test(text)) return { code: "timeout", message: "The provider did not answer in time. Nothing was changed; the request can be repeated." };
  if (status !== null && status >= 500) return { code: "provider_unavailable", message: "The provider reported a temporary error. Nothing was changed; the request can be repeated." };
  return null;
}
