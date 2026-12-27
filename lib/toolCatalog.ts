// KYVORIX AI — one metadata contract for every native tool (Revision 2, section 26).
import { isMcpWriteToolName } from "./githubMcpSchema";
import { remoteMcpToolName } from "./remoteMcpNames";
// A tool is only offered to the model when it is listed here. The model receives the full safe catalog and
// decides which tool is relevant from the user's meaning; deterministic keyword routing is not authoritative.
// Pure and dependency-free so it can be verified directly.

export type ToolRisk = "read_only" | "approval_required";
export type ToolDomain = "web" | "github" | "supabase" | "vercel" | "command" | "wikipedia" | "capability";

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
  kyvorix_task_plan: { version: 1, domain: "capability", tags: ["plan", "todo", "checklist"], risk: "read_only", connection: null, timeoutMs: 5_000, concurrencyGroup: "read", idempotent: true, evidence: ["items"] },
  kyvorix_daily_news: { version: 1, domain: "capability", tags: ["news", "daily", "headlines"], risk: "read_only", connection: null, timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["edition"] },
  kyvorix_capability_guide: { version: 1, domain: "capability", tags: ["capabilities", "skill", "runbook", "status"], risk: "read_only", connection: null, timeoutMs: 10_000, concurrencyGroup: "read", idempotent: true, evidence: ["sections"] },
  web_fetch_url: { version: 1, domain: "web", tags: ["url", "page", "link"], risk: "read_only", connection: null, timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["url", "content"] },
  tavily_web_research: { version: 1, domain: "web", tags: ["search", "research", "news", "latest"], risk: "read_only", connection: "tavily", timeoutMs: 25_000, concurrencyGroup: "read", idempotent: true, evidence: ["query", "sources"] },
  tavily_search_images: { version: 1, domain: "web", tags: ["images", "photos", "search", "visual"], risk: "read_only", connection: "tavily", timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["query", "images"] },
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
  supabase_list_policies: { version: 1, domain: "supabase", tags: ["supabase", "read"], risk: "read_only", connection: "supabase", timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["project", "policies"] },
  supabase_get_advisors: { version: 1, domain: "supabase", tags: ["supabase", "read"], risk: "read_only", connection: "supabase", timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["project", "findings"] },
  supabase_list_edge_functions: { version: 1, domain: "supabase", tags: ["supabase", "read"], risk: "read_only", connection: "supabase", timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["project", "functions"] },
  supabase_mcp_status: { version: 1, domain: "supabase", tags: ["supabase", "read"], risk: "read_only", connection: "supabase", timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["state"] },
  vercel_get_deployment: { version: 1, domain: "vercel", tags: ["vercel", "read"], risk: "read_only", connection: "vercel", timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["project", "deployment"] },
  vercel_get_build_logs: { version: 1, domain: "vercel", tags: ["vercel", "read"], risk: "read_only", connection: "vercel", timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["project", "lines"] },
  vercel_list_domains: { version: 1, domain: "vercel", tags: ["vercel", "read"], risk: "read_only", connection: "vercel", timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["project", "domains"] },
  vercel_list_env_names: { version: 1, domain: "vercel", tags: ["vercel", "read"], risk: "read_only", connection: "vercel", timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["project", "variables"] },
  vercel_mcp_status: { version: 1, domain: "vercel", tags: ["vercel", "read"], risk: "read_only", connection: "vercel", timeoutMs: 20_000, concurrencyGroup: "read", idempotent: true, evidence: ["state"] },
  kyvorix_run_development_tasks: { version: 1, domain: "command", tags: ["clone", "audit", "install", "build", "test", "run", "push"], risk: "approval_required", connection: "github", timeoutMs: 60_000, concurrencyGroup: "command", idempotent: false, evidence: ["job"] },
  kyvorix_view_screenshot: { version: 1, domain: "command", tags: ["screenshot", "vision", "ui", "design"], risk: "read_only", connection: "github", timeoutMs: 45_000, concurrencyGroup: "command", idempotent: true, evidence: ["job", "views"] },
  kyvorix_get_development_task_status: { version: 1, domain: "command", tags: ["status", "task", "progress"], risk: "read_only", connection: "github", timeoutMs: 60_000, concurrencyGroup: "command", idempotent: true, evidence: ["job", "steps"] },
};

export function isCataloguedTool(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(TOOL_CATALOG, name) || /^github_mcp_[A-Za-z0-9_-]{1,80}$/.test(name) || remoteMcpToolName(name) !== null;
}

/** Only tools with a catalog entry may ever be offered; the rest are dropped (fail closed). */
export function catalogEntry(name: string): ToolCatalogEntry | null {
  if (Object.prototype.hasOwnProperty.call(TOOL_CATALOG, name)) return TOOL_CATALOG[name];
  const remote = remoteMcpToolName(name);
  if (remote) {
    return { version: 1, domain: remote.provider, tags: [remote.provider, "mcp", "read"], risk: "read_only", connection: remote.provider, timeoutMs: 25_000, concurrencyGroup: "read", idempotent: true, evidence: ["ok"] };
  }
  if (/^github_mcp_[A-Za-z0-9_-]{1,80}$/.test(name)) {
    const write = isMcpWriteToolName(name);
    return { version: 1, domain: "github", tags: ["github", "mcp", "repository", ...(write ? ["write"] : ["read"])], risk: write ? "approval_required" : "read_only", connection: "github", timeoutMs: write ? 30_000 : 20_000, concurrencyGroup: write ? "command" : "read", idempotent: !write, evidence: ["ok"] };
  }
  return null;
}

/**
 * Keeps only catalogued tools. Relevance is decided by the model from the full safe catalog rather than by
 * matching words in the user's message. This preserves the catalog allowlist without semantic blind spots.
 */
export function selectRelevantTools<T extends { name: string }>(definitions: T[]): T[] {
  return definitions.filter((definition) => isCataloguedTool(definition.name));
}
