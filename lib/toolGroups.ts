// KYVORIX AI — which tool schemas are sent with a model round. Pure and dependency-free.
//
// Only the schema list is trimmed; every available tool stays callable. Groups are chosen by the router model's
// domain decision, and the model can load any other group itself. No user wording is inspected: tools are grouped
// by their own names.

export const TOOL_GROUPS = ["command", "github_public", "github_advanced", "supabase", "vercel"] as const;
export type ToolGroup = (typeof TOOL_GROUPS)[number];
export const LOAD_TOOLS_NAME = "kyvorix_load_tools";

const GROUP_PURPOSE: Record<ToolGroup, string> = {
  command: "run code in an isolated runner: clone, install, build, lint, test, audit, shell command, git push, screenshots, task status, and a live browser that visits real websites, clicks and fills them in",
  github_public: "search GitHub and open any public repository",
  github_advanced: "connected GitHub beyond reading files: issues, pull requests, commits, branches, code search and approval-gated writes",
  supabase: "the user's Supabase projects, tables, columns and rows",
  vercel: "the user's Vercel projects and deployments",
};

/** null means the tool is always sent. */
export function toolGroupOf(name: string): ToolGroup | null {
  if (name === "kyvorix_run_development_tasks" || name === "kyvorix_get_development_task_status" || name === "kyvorix_view_screenshot") return "command";
  if (name === "github_search_repositories" || name === "github_public_repo") return "github_public";
  if (name.startsWith("github_mcp_")) return "github_advanced";
  if (name.startsWith("supabase_")) return "supabase";
  if (name.startsWith("vercel_")) return "vercel";
  return null;
}

/** Groups loaded before the first round. Without a router decision everything is loaded. */
export function initialToolGroups(domains: readonly string[] | undefined): Set<ToolGroup> {
  if (!domains) return new Set(TOOL_GROUPS);
  const groups = new Set<ToolGroup>();
  if (domains.includes("github")) { groups.add("command"); groups.add("github_public"); }
  if (domains.includes("supabase")) groups.add("supabase");
  if (domains.includes("vercel")) groups.add("vercel");
  return groups;
}

/** The loader tool, listing exactly what is not loaded yet; null when nothing is left. */
export function loadToolsDefinition(names: readonly string[], loaded: ReadonlySet<ToolGroup>) {
  const available = TOOL_GROUPS.filter((group) => !loaded.has(group) && names.some((name) => toolGroupOf(name) === group));
  if (available.length === 0) return null;
  const listing = available.map((group) => `${group} (${GROUP_PURPOSE[group]}): ${names.filter((name) => toolGroupOf(name) === group).join(", ")}`).join("; ");
  return {
    name: LOAD_TOOLS_NAME,
    description: `More tools exist than are loaded. Whenever the request needs one of these, call this first and then call the tool; never say you cannot do something listed here. ${listing}.`,
    parameters: {
      type: "object" as const,
      properties: { groups: { type: "array" as const, items: { type: "string" as const, enum: [...available] }, description: "Groups to load." } },
      required: ["groups"],
      additionalProperties: false as const,
    },
  };
}

export function requestedToolGroups(args: unknown): ToolGroup[] {
  const raw = args && typeof args === "object" ? (args as { groups?: unknown }).groups : undefined;
  return Array.isArray(raw) ? TOOL_GROUPS.filter((group) => raw.includes(group)) : [];
}
