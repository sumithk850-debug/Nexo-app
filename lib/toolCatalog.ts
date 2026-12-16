// KYVORIX AI — one metadata contract for every native tool (Revision 2, section 26).
import { isMcpWriteToolName } from "./githubMcpSchema";
// A tool is only offered to the model when it is listed here; relevance selection then exposes only the
// domains the request is about, so unrelated tools (and their prompt cost and risk) never appear.
// Pure and dependency-free so it can be verified directly.

export type ToolRisk = "read_only" | "approval_required";
export type ToolDomain = "web" | "github" | "supabase" | "vercel" | "command" | "wikipedia";

export interface ToolCatalogEntry {
  version: number;
  domain: ToolDomain;
  tags: string[];
  risk: ToolRisk;
  /** Integration that must be connected for the tool to work (null = none). */
  connection: "github" | "supabase" | "vercel" | "tavily" | "wikipedia" | null;
  timeoutMs: number;
  /** Calls in the same group never run side by side. */
  concurrencyGroup: "read" | "command";
  /** True when repeating the call is harmless. */
  idempotent: boolean;
  /** Result fields that must exist for the call to count as verified (mirrors lib/toolCallGuard.ts). */
  evidence: string[];
}

export const TOOL_CATALOG: Record<string, ToolCatalogEntry> = {
  web_fetch_url: { version: 1, domain: "web", tags: ["url", "page", "link"], risk: "read_only", connection: null, timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["url", "content"] },
  tavily_web_research: { version: 1, domain: "web", tags: ["search", "research", "news", "latest"], risk: "read_only", connection: "tavily", timeoutMs: 25_000, concurrencyGroup: "read", idempotent: true, evidence: ["query", "sources"] },
  wikipedia_search: { version: 1, domain: "wikipedia", tags: ["wikipedia", "encyclopedia"], risk: "read_only", connection: "wikipedia", timeoutMs: 15_000, concurrencyGroup: "read", idempotent: true, evidence: ["results"] },
  github_search_repositories: { version: 1, domain: "github", tags: ["public", "search", "repositories"], risk: "read_only", connection: null, timeoutMs: 15_000, concurrencyGroup: "read", idempotent: true, evidence: ["query", "repositories"] },
  github_public_repo: { version: 1, domain: "github", tags: ["public", "repository", "readme"], risk: "read_only", connection: null, timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["repository", "kind"] },
  github_list_files: { version: 1, domain: "github", tags: ["selected", "files", "tree"], risk: "read_only", connection: "github", timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["repository", "files"] },
  github_read_file: { version: 1, domain: "github", tags: ["selected", "file", "code"], risk: "read_only", connection: "github", timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["repository", "path", "content"] },
  github_read_files: { version: 1, domain: "github", tags: ["selected", "files", "batch"], risk: "read_only", connection: "github", timeoutMs: 30_000, concurrencyGroup: "read", idempotent: true, evidence: ["repository", "files"] },
  supabase_list_projects: { version: 1, domain: "supabase", tags: ["database", "projects"], risk: "read_only", connection: "supabase", timeoutMs: 15_000, concurrencyGroup: "read", idempotent: true, evidence: ["projects"] },
  supabase_list_tables: { version: 1, domain: "supabase", tags: ["database", "tables"], risk: "read_only", connection: "supabase", timeoutMs: 15_000, concurrencyGroup: "read", idempotent: true, evidence: ["project", "tables"] },
  supabase_describe_table: { version: 1, domain: "supabase", tags: ["database", "columns", "schema"], risk: "read_only", connection: "supabase", timeoutMs: 15_000, concurrencyGroup: "read", idempotent: true, evidence: ["project", "table", "columns"] },
  supabase_read_rows: { version: 1, domain: "supabase", tags: ["database", "rows", "sample"], risk: "read_only", connection: "supabase", timeoutMs: 15_000, concurrencyGroup: "read", idempotent: true, evidence: ["project", "table", "rows"] },
  vercel_list_projects: { version: 1, domain: "vercel", tags: ["deploy", "projects"], risk: "read_only", connection: "vercel", timeoutMs: 15_000, concurrencyGroup: "read", idempotent: true, evidence: ["projects"] },
  vercel_list_deployments: { version: 1, domain: "vercel", tags: ["deploy", "deployments", "status"], risk: "read_only", connection: "vercel", timeoutMs: 15_000, concurrencyGroup: "read", idempotent: true, evidence: ["project", "deployments"] },
  kyvorix_run_development_tasks: { version: 1, domain: "command", tags: ["clone", "audit", "install", "build", "test", "run", "push"], risk: "approval_required", connection: "github", timeoutMs: 60_000, concurrencyGroup: "command", idempotent: false, evidence: ["job"] },
  kyvorix_view_screenshot: { version: 1, domain: "command", tags: ["screenshot", "vision", "ui", "design"], risk: "read_only", connection: "github", timeoutMs: 45_000, concurrencyGroup: "command", idempotent: true, evidence: ["job", "views"] },
  kyvorix_get_development_task_status: { version: 1, domain: "command", tags: ["status", "task", "progress"], risk: "read_only", connection: "github", timeoutMs: 60_000, concurrencyGroup: "command", idempotent: true, evidence: ["job", "steps"] },
};

export function isCataloguedTool(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(TOOL_CATALOG, name) || /^github_mcp_[A-Za-z0-9_-]{1,80}$/.test(name);
}

/** Only tools with a catalog entry may ever be offered; the rest are dropped (fail closed). */
export function catalogEntry(name: string): ToolCatalogEntry | null {
  if (Object.prototype.hasOwnProperty.call(TOOL_CATALOG, name)) return TOOL_CATALOG[name];
  if (/^github_mcp_[A-Za-z0-9_-]{1,80}$/.test(name)) {
    const write = isMcpWriteToolName(name);
    return { version: 1, domain: "github", tags: ["github", "mcp", "repository", ...(write ? ["write"] : ["read"])], risk: write ? "approval_required" : "read_only", connection: "github", timeoutMs: write ? 30_000 : 20_000, concurrencyGroup: write ? "command" : "read", idempotent: !write, evidence: ["ok"] };
  }
  return null;
}

const DOMAIN_HINTS: Array<[ToolDomain, RegExp]> = [
  ["github", /github|repo(?:sitory|sitories|s)?\b|\bcommit|branch|pull request|\bpr\b|readme|package\.json|source code|\.(?:ts|tsx|js|py|md|json)\b|ගිට්|රිපෝ|ෆයිල්/i],
  ["supabase", /supabase|database|\bdb\b|\bsql\b|schema|tables?\b|columns?\b|rows?\b|ඩේටාබේස්|ටේබල්/i],
  ["vercel", /vercel|deploy(?:ment|ments|ed)?\b|\bhosting|production url|ඩිප්ලෝයි/i],
  ["command", /\b(?:clone|audit|security|install|build|lint|test|run|npm|pnpm|yarn|pip|cargo|push|task|command)\b|රන්|බිල්ඩ්|ටෙස්ට්|ක්ලෝන්|ඕඩිට්/i],
  ["wikipedia", /wikipedia|wiki\b|විකිපීඩියා/i],
  ["web", /https?:\/\/|www\.|search|latest|news|current|today|price|release|web\b|google|සොයන්න|අලුත්ම|පුවත්/i],
];

/** Domains the message is about. Empty = no clear signal, so every available tool stays offered. */
export function relevantDomains(message: string): Set<ToolDomain> {
  const text = String(message ?? "").slice(0, 4_000);
  const found = new Set<ToolDomain>();
  for (const [domain, pattern] of DOMAIN_HINTS) if (pattern.test(text)) found.add(domain);
  return found;
}

/**
 * Keeps only catalogued tools, and (when the message clearly names domains) only those domains.
 * A URL always keeps web_fetch_url, and web research always keeps its public-GitHub navigation neighbours.
 */
export function selectRelevantTools<T extends { name: string }>(definitions: T[], message: string): T[] {
  const known = definitions.filter((definition) => isCataloguedTool(definition.name));
  const domains = relevantDomains(message);
  if (domains.size === 0) return known;
  if (domains.has("web") && !domains.has("github")) domains.add("github");
  if (domains.has("github")) domains.add("web");
  const picked = known.filter((definition) => { const entry = catalogEntry(definition.name); return Boolean(entry && domains.has(entry.domain)); });
  // Never end up with nothing: a wrong guess must not remove the model's ability to act.
  return picked.length > 0 ? picked : known;
}
