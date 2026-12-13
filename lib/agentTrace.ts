// KYVORIX AI — secret-safe structured tracing (Rev3 observability). OpenTelemetry-shaped (traceId, spanId, attributes)
// without the dependency: one JSON line per finished span on stdout, which Vercel log drains can forward to any
// OTLP-capable backend later. Only allow-listed scalar attributes are kept; strings are shortened and anything that
// looks like a credential is replaced, so prompts, tool arguments and tokens can never leak through a trace.

import { randomBytes } from "node:crypto";

const SECRET_LIKE = /(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9._~+/-]{8,}|AIza[0-9A-Za-z_-]{20,})/g;
const ALLOWED_ATTRIBUTES = new Set([
  "mission", "step", "model", "provider", "tool", "outcome", "status", "attempt", "toolCalls", "toolFailures",
  "inputTokens", "outputTokens", "rounds", "retryAfterSeconds", "evidenceLevel", "chars",
]);

export type SpanAttributes = Record<string, string | number | boolean | null | undefined>;

export function sanitizeAttributes(attributes: SpanAttributes): Record<string, string | number | boolean> {
  const clean: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (!ALLOWED_ATTRIBUTES.has(key) || value === null || value === undefined) continue;
    clean[key] = typeof value === "string" ? value.replace(SECRET_LIKE, "[redacted]").slice(0, 120) : value;
  }
  return clean;
}

export interface Span { end(attributes?: SpanAttributes): void; readonly traceId: string; readonly spanId: string }

export function startSpan(name: string, attributes: SpanAttributes = {}, parent?: { traceId: string }, sink: (line: string) => void = (line) => console.log(line)): Span {
  const traceId = parent?.traceId ?? randomBytes(8).toString("hex");
  const spanId = randomBytes(4).toString("hex");
  const startedAt = Date.now();
  let ended = false;
  return {
    traceId, spanId,
    end(more = {}) {
      if (ended) return;
      ended = true;
      sink(JSON.stringify({ trace: true, name, traceId, spanId, durationMs: Date.now() - startedAt, ...sanitizeAttributes({ ...attributes, ...more }) }));
    },
  };
}
