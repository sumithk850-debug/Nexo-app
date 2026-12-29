/**
 * Chat marker that asks the UI to show an inline Integrations Connect Card.
 * Carries only the integration id, connection state, and short human reason — never tokens or secrets.
 */
import { CONNECTABLE_INTEGRATIONS, type ConnectableIntegration } from "@/lib/intentRouter";

export const CONNECT_REQUEST_HEADER = "X-Kyvorix-Connect-Requests";

const BLOCK = /```kyvorix-connect-request\s*\n([\s\S]*?)```/gi;
const VALID_STATES = ["disconnected", "disabled"] as const;

export type ConnectRequestState = (typeof VALID_STATES)[number];

export interface IntegrationConnectRequest {
  integration: ConnectableIntegration;
  state: ConnectRequestState;
  reason?: string;
}

function cleanReason(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 220);
  return trimmed || undefined;
}

function normalize(value: unknown): IntegrationConnectRequest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const integration = record.integration;
  if (typeof integration !== "string" || !(CONNECTABLE_INTEGRATIONS as readonly string[]).includes(integration)) {
    return null;
  }
  const rawState = record.state;
  const state: ConnectRequestState =
    typeof rawState === "string" && (VALID_STATES as readonly string[]).includes(rawState)
      ? (rawState as ConnectRequestState)
      : "disconnected";
  const reason = cleanReason(record.reason);
  return {
    integration: integration as ConnectableIntegration,
    state,
    ...(reason ? { reason } : {}),
  };
}

export function parseConnectRequestsHeader(header: string | null): IntegrationConnectRequest[] {
  if (!header) return [];
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(header));
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.slice(0, 12).flatMap((item) => {
      const request = normalize(typeof item === "string" ? { integration: item } : item);
      if (!request || seen.has(request.integration)) return [];
      seen.add(request.integration);
      return [request];
    }).slice(0, 3);
  } catch {
    return [];
  }
}

export function createConnectRequestBlock(request: IntegrationConnectRequest): string {
  const payload: IntegrationConnectRequest = {
    integration: request.integration,
    state: request.state,
    ...(cleanReason(request.reason) ? { reason: cleanReason(request.reason) } : {}),
  };
  return ["```kyvorix-connect-request", JSON.stringify(payload), "```"].join("\n");
}

export function parseConnectRequestBlocks(content: string): IntegrationConnectRequest[] {
  const found: IntegrationConnectRequest[] = [];
  for (const match of content.matchAll(BLOCK)) {
    try {
      const request = normalize(JSON.parse(match[1]));
      if (request && !found.some((item) => item.integration === request.integration)) {
        found.push(request);
      }
    } catch {
      // Invalid blocks are ignored.
    }
  }
  return found.slice(0, 3);
}

export function stripConnectRequestBlocks(content: string): string {
  return content.replace(BLOCK, "").replace(/\n{3,}/g, "\n\n").trim();
}
