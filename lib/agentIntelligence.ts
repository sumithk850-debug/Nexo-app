import { classifyCommandIntent } from "./commandExecutionIntent";

export type AgentIntent = "chat" | "web_research" | "web_browse" | "github" | "supabase" | "vercel" | "development_task";
export function classifyAgentIntent(query: string): AgentIntent {
  const q=query.trim().toLowerCase();
  if (!q) return "chat";
  // Questions and capability checks must not enter the runner path.
  if (classifyCommandIntent(query) === "run") return "development_task";
  if (/(?:github|repository|repo|git hub)/i.test(q)) return "github";
  if (/(?:supabase|database|schema|table|sql)/i.test(q)) return "supabase";
  if (/(?:vercel|deployment|deploy|build logs)/i.test(q)) return "vercel";
  if (/https?:\/\//i.test(q)) return "web_browse";
  if (/(?:latest|newest|current|today|recent|අලුත්ම|නවතම|දැනට|අද)/i.test(q)) return "web_research";
  return "chat";
}
export async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, mapper: (item: T, index: number) => Promise<R>): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("Concurrency limit must be a positive integer.");
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}
export function isToolCatalogModelSupported(provider: string, modelId: string, registeredModelIds: readonly string[]): boolean {
  return Boolean(provider.trim() && modelId.trim() && registeredModelIds.includes(modelId));
}

export function selectToolCatalog<T extends { name: string }>(definitions: readonly T[], query: string, commandIntent = false): T[] {
  if (commandIntent) return definitions.filter((item) => item.name === "kyvorix_run_development_tasks" || item.name === "kyvorix_get_development_task_status" || item.name === "kyvorix_view_screenshot");
  const q = query.toLowerCase();
  const families: string[] = [];
  if (/github|repository|repo|git hub/.test(q)) families.push("github_");
  if (/supabase|database|schema|table|sql/.test(q)) families.push("supabase_");
  if (/vercel|deployment|deploy/.test(q)) families.push("vercel_");
  if (/https?:\/\//.test(q) || /website|webpage|url|link/.test(q)) families.push("web_fetch_url");
  if (/latest|newest|current|today|recent|research|search|සොය|අලුත්ම|නවතම|අද/.test(q)) families.push("tavily_web_research", "wikipedia_search", "web_fetch_url");
  if (families.length === 0) return [...definitions];
  const selected = definitions.filter((item) => item.name === "web_fetch_url" || families.some((family) => family.endsWith("_") ? item.name.startsWith(family) : item.name === family));
  return selected.length ? selected : [...definitions];
}
