/**
 * Chat marker that asks the UI to show the secure repository-token panel.
 * The marker carries only a repository name - never a token.
 */
const BLOCK = /```kyvorix-token-request\s*\n([\s\S]*?)```/gi;
const SAFE_REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export interface TokenRequest {
  repository: string;
}

function normalize(value: unknown): TokenRequest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const repository = (value as Record<string, unknown>).repository;
  if (typeof repository !== "string" || repository.length > 140 || !SAFE_REPOSITORY.test(repository)) return null;
  return { repository };
}

export function parseTokenRequestsHeader(header: string | null): TokenRequest[] {
  if (!header) return [];
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(header));
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.slice(0, 20).flatMap((item) => {
      const request = normalize(typeof item === "string" ? { repository: item } : item);
      if (!request || seen.has(request.repository.toLowerCase())) return [];
      seen.add(request.repository.toLowerCase());
      return [request];
    }).slice(0, 3);
  } catch {
    return [];
  }
}

export function createTokenRequestBlock(request: TokenRequest): string {
  return ["```kyvorix-token-request", JSON.stringify({ repository: request.repository }), "```"].join("\n");
}

export function parseTokenRequestBlocks(content: string): TokenRequest[] {
  const found: TokenRequest[] = [];
  for (const match of content.matchAll(BLOCK)) {
    try {
      const request = normalize(JSON.parse(match[1]));
      if (request && !found.some((item) => item.repository.toLowerCase() === request.repository.toLowerCase())) found.push(request);
    } catch {
      // Invalid blocks are ignored.
    }
  }
  return found;
}

export function stripTokenRequestBlocks(content: string): string {
  return content.replace(BLOCK, "").replace(/\n{3,}/g, "\n\n").trim();
}
