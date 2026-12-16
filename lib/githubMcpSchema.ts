import type { ToolDefinitionLike, ToolPropertyLike } from "./toolCallGuard";
type JsonSchema = Record<string, unknown>;
function isRecord(value: unknown): value is JsonSchema {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function schemaType(schema: JsonSchema): string {
  const raw = schema.type;
  if (Array.isArray(schema.anyOf) || Array.isArray(schema.oneOf)) return "union";
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    const selected = raw.find((item) => typeof item === "string" && item !== "null");
    if (typeof selected === "string") return selected;
  }
  if (isRecord(schema.properties)) return "object";
  if (isRecord(schema.items)) return "array";
  return "string";
}
export function mapMcpPropertySchema(input: unknown): ToolPropertyLike | null {
  if (!isRecord(input)) return null;
  const type = schemaType(input);
  if (type === "union") {
    const variants = (Array.isArray(input.anyOf) ? input.anyOf : input.oneOf) as unknown[];
    const mappedVariants = variants.slice(0, 12).map(mapMcpPropertySchema).filter((item): item is ToolPropertyLike => Boolean(item));
    return mappedVariants.length ? { type: "union", ...(Array.isArray(input.anyOf) ? { anyOf: mappedVariants } : { oneOf: mappedVariants }) } : null;
  }
  if (!["string", "number", "integer", "boolean", "array", "object"].includes(type)) return null;
  const mapped: ToolPropertyLike = { type };
  if (typeof input.description === "string") mapped.description = input.description.slice(0, 1_000);
  if (Array.isArray(input.enum)) mapped.enum = input.enum.filter((v) => ["string", "number", "boolean"].includes(typeof v)).slice(0, 100);
  for (const key of ["minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems"] as const) {
    const value = input[key];
    if (typeof value === "number" && Number.isFinite(value)) mapped[key] = value;
  }
  if (typeof input.pattern === "string" && input.pattern.length <= 200) mapped.pattern = input.pattern;
  if (input.format === "uri" || input.format === "url") mapped.format = input.format;
  if (type === "object") {
    const properties: Record<string, ToolPropertyLike> = {};
    if (isRecord(input.properties)) for (const [name, property] of Object.entries(input.properties).slice(0, 80)) {
      const child = mapMcpPropertySchema(property);
      if (child) properties[name] = child;
    }
    mapped.properties = properties;
    mapped.required = Array.isArray(input.required) ? input.required.filter((v): v is string => typeof v === "string" && v in properties).slice(0, 80) : [];
    mapped.additionalProperties = input.additionalProperties !== false;
  }
  if (type === "array") {
    const item = mapMcpPropertySchema(input.items);
    if (!item) return null;
    mapped.items = item;
  }
  return mapped;
}
export function mapMcpToolDefinition(tool: { name: string; description?: string; inputSchema?: unknown }): ToolDefinitionLike | null {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(tool.name)) return null;
  const root = isRecord(tool.inputSchema) ? tool.inputSchema : {};
  if (schemaType(root) !== "object") return null;
  const properties: Record<string, ToolPropertyLike> = {};
  if (isRecord(root.properties)) for (const [name, property] of Object.entries(root.properties).slice(0, 80)) {
    const child = mapMcpPropertySchema(property);
    if (child) properties[name] = child;
  }
  const required = Array.isArray(root.required) ? root.required.filter((v): v is string => typeof v === "string" && v in properties).slice(0, 80) : [];
  return { name: "github_mcp_" + tool.name, description: (tool.description || "GitHub MCP tool.").slice(0, 1_500), parameters: { type: "object", properties, required, additionalProperties: false } };
}
export function originalMcpToolName(exposedName: string): string | null {
  const prefix = "github_mcp_";
  if (!exposedName.startsWith(prefix)) return null;
  const name = exposedName.slice(prefix.length);
  return /^[A-Za-z0-9_-]{1,80}$/.test(name) ? name : null;
}


/**
 * The official remote server exposes read and write tools from the same toolsets.
 * Treat only known retrieval verbs as read-only; every unknown verb fails closed
 * into the explicit chat-approval path.
 */
export function isMcpWriteToolName(exposedName: string): boolean {
  const name = originalMcpToolName(exposedName) ?? exposedName.replace(/^github_mcp_/, "");
  return !/^(get|list|search|read|fetch|find|compare|check|view|query|whoami|issue_read|pull_request_read|repository_read|code_search|commit_search|branch_search|workflow_run_read|actions_list)(_|$)/i.test(name);
}


/** Write tools deliberately exposed by KYVORIX for this workflow. Other GitHub
 * mutation tools (organization settings, secrets, repository deletion, etc.)
 * remain unavailable even if the remote server advertises them.
 */
const SUPPORTED_GITHUB_MCP_WRITE_TOOLS = new Set([
  "create_or_update_file",
  "push_files",
  "delete_file",
  "create_branch",
  "create_issue",
  "issue_write",
  "create_pull_request",
  "merge_pull_request",
]);

export function isSupportedGitHubMcpWriteToolName(exposedName: string): boolean {
  const name = originalMcpToolName(exposedName) ?? exposedName.replace(/^github_mcp_/, "");
  return SUPPORTED_GITHUB_MCP_WRITE_TOOLS.has(name);
}
