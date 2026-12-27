import { remoteMcpToolName } from "./remoteMcpNames";
export interface ToolPropertyLike {
  type: string;
  description?: string;
  items?: ToolPropertyLike;
  properties?: Record<string, ToolPropertyLike>;
  required?: string[];
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  format?: "uri" | "url";
  additionalProperties?: boolean;
  anyOf?: ToolPropertyLike[];
  oneOf?: ToolPropertyLike[];
}
export interface ToolDefinitionLike {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, ToolPropertyLike>;
    required?: string[];
    additionalProperties?: boolean;
  };
}
export interface ToolValidationResult { valid: boolean; args: Record<string, unknown>; errors: string[]; }
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function matchesType(value: unknown, type: string): boolean {
  if (type === "string") return typeof value === "string";
  if (type === "number" || type === "integer") return typeof value === "number" && Number.isFinite(value) && (type !== "integer" || Number.isInteger(value));
  if (type === "boolean") return typeof value === "boolean";
  if (type === "array") return Array.isArray(value);
  if (type === "object") return isRecord(value);
  return false;
}
function validateValue(value: unknown, schema: ToolPropertyLike, path: string, errors: string[]): void {
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants?.length) {
    const matches = variants.map((variant) => {
      const branchErrors: string[] = [];
      validateValue(value, variant, path, branchErrors);
      return branchErrors.length === 0;
    });
    const valid = schema.anyOf ? matches.some(Boolean) : matches.filter(Boolean).length === 1;
    if (!valid) errors.push("Argument " + path + " does not match the required schema alternatives.");
    return;
  }
  if (!matchesType(value, schema.type)) { errors.push(`Argument ${path} must be of type ${schema.type}.`); return; }
  if (schema.enum && !schema.enum.some((entry) => Object.is(entry, value))) errors.push(`Argument ${path} must be one of the allowed values.`);
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`Argument ${path} is too short.`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`Argument ${path} is too long.`);
    if (schema.pattern) { try { if (!new RegExp(schema.pattern).test(value)) errors.push(`Argument ${path} has an invalid format.`); } catch { errors.push(`Argument ${path} has an invalid schema pattern.`); } }
    if (schema.format === "uri" || schema.format === "url") { try { const url = new URL(value); if (!["http:", "https:"].includes(url.protocol)) throw new Error(); } catch { errors.push(`Argument ${path} must be a valid HTTP(S) URL.`); } }
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`Argument ${path} is below its minimum.`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`Argument ${path} exceeds its maximum.`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`Argument ${path} has too few items.`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`Argument ${path} has too many items.`);
    if (schema.items) value.forEach((item, index) => validateValue(item, schema.items!, `${path}[${index}]`, errors));
  }
  if (isRecord(value) && schema.properties) {
    for (const key of schema.required ?? []) if (!(key in value) || value[key] === null || value[key] === "") errors.push(`Missing required argument: ${path}.${key}.`);
    if (schema.additionalProperties === false) for (const key of Object.keys(value)) if (!(key in schema.properties)) errors.push(`Unexpected argument: ${path}.${key}.`);
    for (const [key, child] of Object.entries(schema.properties)) if (key in value) validateValue(value[key], child, `${path}.${key}`, errors);
  }
}
export function validateToolCall(definition: ToolDefinitionLike, rawArgs: unknown): ToolValidationResult {
  if (!isRecord(rawArgs)) return { valid: false, args: {}, errors: ["Arguments must be a JSON object."] };
  const args: Record<string, unknown> = { ...rawArgs };
  const properties = definition.parameters.properties ?? {};
  for (const [name, value] of Object.entries(args)) {
    const property = properties[name];
    if (!property || typeof value !== "string") continue;
    const trimmed = value.trim();
    if ((property.type === "number" || property.type === "integer") && trimmed !== "" && Number.isFinite(Number(trimmed))) args[name] = Number(trimmed);
    else if (property.type === "boolean" && /^(true|false)$/i.test(trimmed)) args[name] = trimmed.toLowerCase() === "true";
    else if (property.type === "array" && trimmed.startsWith("[")) { try { const parsed = JSON.parse(trimmed); if (Array.isArray(parsed)) args[name] = parsed; } catch { /* validation reports the type error */ } }
  }
  const errors: string[] = [];
  for (const key of definition.parameters.required ?? []) if (!(key in args) || args[key] === null || args[key] === undefined || args[key] === "") errors.push(`Missing required argument: ${key}.`);
  if (definition.parameters.additionalProperties === false) for (const key of Object.keys(args)) if (!(key in properties)) errors.push(`Unexpected argument: ${key}.`);
  for (const [key, value] of Object.entries(args)) if (key in properties) validateValue(value, properties[key], key, errors);
  return { valid: errors.length === 0, args, errors };
}
export interface ToolVerificationResult { verified: boolean; partial?: boolean; summary: string; completeness: "complete" | "partial" | "unknown" | "failed"; }

/** Result state used by model context and action cards. */
export function verificationStatus(toolName: string, result: unknown): "verified" | "partial" | "failed" {
  const check = verifyToolResult(toolName, result);
  return !check.verified ? "failed" : check.partial ? "partial" : "verified";
}
const EVIDENCE_CHECKS: Record<string, (result: Record<string, unknown>) => boolean> = {
  kyvorix_task_plan: r => Array.isArray(r.items) && r.items.length > 0,
  kyvorix_daily_news: r => typeof r.edition === "string" && r.edition.trim().length > 0,
  kyvorix_capability_guide: r => Array.isArray(r.sections) && r.sections.length > 0,
  web_fetch_url: r => typeof r.url === "string" && typeof r.content === "string" && r.content.trim().length > 0,
  tavily_web_research: r => typeof r.query === "string" && Array.isArray(r.sources),
  tavily_search_images: r => typeof r.query === "string" && Array.isArray(r.images),
  wikipedia_search: r => Array.isArray(r.results),
  github_read_file: r => typeof r.repository === "string" && typeof r.path === "string" && typeof r.content === "string",
  github_read_files: r => typeof r.repository === "string" && Array.isArray(r.files),
  github_list_files: r => typeof r.repository === "string" && Array.isArray(r.files),
  github_public_repo: r => typeof r.repository === "string" && ["overview", "directory", "file"].includes(String(r.kind)),
  github_search_repositories: r => typeof r.query === "string" && Array.isArray(r.repositories),
  supabase_list_projects: r => Array.isArray(r.projects),
  supabase_list_tables: r => isRecord(r.project) && Array.isArray(r.tables),
  supabase_describe_table: r => isRecord(r.project) && typeof r.table === "string" && Array.isArray(r.columns),
  supabase_read_rows: r => isRecord(r.project) && typeof r.table === "string" && Array.isArray(r.rows),
  vercel_list_projects: r => Array.isArray(r.projects),
  vercel_list_deployments: r => isRecord(r.project) && Array.isArray(r.deployments),
  supabase_list_policies: r => isRecord(r.project) && Array.isArray(r.policies),
  supabase_get_advisors: r => isRecord(r.project) && Array.isArray(r.findings),
  supabase_list_edge_functions: r => isRecord(r.project) && Array.isArray(r.functions),
  supabase_mcp_status: r => typeof r.state === "string" && Array.isArray(r.tools),
  vercel_get_deployment: r => isRecord(r.project) && isRecord(r.deployment),
  vercel_get_build_logs: r => isRecord(r.project) && Array.isArray(r.lines),
  vercel_list_domains: r => isRecord(r.project) && Array.isArray(r.domains),
  vercel_list_env_names: r => isRecord(r.project) && Array.isArray(r.variables),
  vercel_mcp_status: r => typeof r.state === "string" && Array.isArray(r.tools),
  kyvorix_run_development_tasks: r => isRecord(r.job) && typeof r.job.id === "string" && typeof r.job.status === "string",
  kyvorix_view_screenshot: r => isRecord(r.job) && typeof r.job.id === "string" && Array.isArray(r.views) && r.views.length > 0 && typeof r.description === "string" && r.description.length > 0,
  kyvorix_get_development_task_status: r => isRecord(r.job) && typeof r.job.id === "string" && typeof r.job.status === "string" && typeof r.finished === "boolean",
};
export function verifyToolResult(toolName: string, result: unknown): ToolVerificationResult {
  if (!isRecord(result)) return { verified: false, summary: "The tool returned no structured result.", completeness: "unknown" };
  if (result.ok === false || typeof result.error === "string") return { verified: false, summary: typeof result.error === "string" ? result.error.slice(0, 240) : "The tool reported an error.", completeness: "failed" };
  if (remoteMcpToolName(toolName)) {
    const hasEvidence = result.ok === true && (isRecord(result.result) || Array.isArray(result.result) || (Array.isArray(result.content) && result.content.length > 0));
    if (!hasEvidence) return { verified: false, summary: "The MCP server did not return verifiable result content.", completeness: "unknown" };
    return result.truncated === true
      ? { verified: true, partial: true, summary: "The MCP server returned a shortened result.", completeness: "partial" }
      : { verified: true, summary: "The MCP server returned a successful structured result.", completeness: "complete" };
  }
  if (toolName.startsWith("github_mcp_")) {
    const hasEvidence = result.ok === true && (isRecord(result.result) || (Array.isArray(result.content) && result.content.length > 0));
    return hasEvidence
      ? { verified: true, summary: "GitHub MCP returned a successful structured result.", completeness: "complete" }
      : { verified: false, summary: "GitHub MCP did not return verifiable result content.", completeness: "unknown" };
  }
  const check = EVIDENCE_CHECKS[toolName];
  if (!check || !check(result)) return { verified: false, summary: "Required evidence is missing or this tool has no registered verifier.", completeness: "unknown" };
  const incomplete = result.truncated === true || result.hasMore === true || result.partial === true
    || (Array.isArray(result.incompletePaths) && result.incompletePaths.length > 0)
    || (toolName === "kyvorix_get_development_task_status" && result.finished === false);
  if (incomplete) return { verified: true, partial: true, summary: toolName === "kyvorix_get_development_task_status" && result.finished === false
    ? "The task is still running: this is a progress snapshot, not a final result."
    : "The tool returned genuine but incomplete (shortened or paged) evidence.", completeness: "partial" };
  return { verified: true, summary: "The tool returned complete structured evidence that passed the server verification guard.", completeness: "complete" };
}
