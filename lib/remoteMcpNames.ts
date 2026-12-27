// KYVORIX AI — names of the Supabase and Vercel MCP tools. Pure and dependency-free.
//
// Only the read tools listed here are ever offered or called, whatever the remote server advertises. Changes to a
// user's project keep going through the existing chat-approval routes.

export type RemoteMcpProvider = "supabase" | "vercel";

export const REMOTE_MCP_READ_TOOLS: Record<RemoteMcpProvider, readonly string[]> = {
  supabase: [
    "search_docs", "list_organizations", "get_organization", "list_projects", "get_project", "get_cost",
    "list_tables", "list_extensions", "list_migrations", "query_logs", "get_issues", "get_advisors",
    "get_project_url", "generate_typescript_types", "list_edge_functions", "get_edge_function", "list_branches",
    "list_storage_buckets", "get_storage_config",
  ],
  vercel: [
    "search_documentation", "search_vercel_documentation", "list_teams", "list_projects", "get_project",
    "list_deployments", "get_deployment", "get_deployment_build_logs", "get_runtime_logs", "get_runtime_errors",
  ],
};

export function remoteMcpToolName(exposedName: string): { provider: RemoteMcpProvider; name: string } | null {
  const match = /^(supabase|vercel)_mcp_([A-Za-z0-9_-]{1,60})$/.exec(exposedName);
  if (!match) return null;
  const provider = match[1] as RemoteMcpProvider;
  return REMOTE_MCP_READ_TOOLS[provider].includes(match[2]) ? { provider, name: match[2] } : null;
}

export type RemoteMcpState = "connected" | "not_connected" | "rejected" | "unreachable";

/** Tells a refused credential apart from a server that could not be reached. */
export function classifyRemoteMcpError(error: unknown): "rejected" | "unreachable" {
  const record = (error && typeof error === "object" ? error : {}) as { status?: unknown; code?: unknown; message?: unknown; name?: unknown };
  if ([record.status, record.code].some((value) => value === 401 || value === 403)) return "rejected";
  const text = `${String(record.name ?? "")} ${String(record.message ?? "")}`;
  return /\b40[13]\b|unauthori[sz]ed|forbidden|invalid[_ ]token/i.test(text) ? "rejected" : "unreachable";
}
