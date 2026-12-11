export interface ToolPropertyLike {
  type: string;
  description?: string;
  items?: { type: string };
  /** Optional JSON-Schema constraints, enforced by the server whatever the provider does. */
  enum?: Array<string | number>;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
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

export interface ToolValidationResult {
  valid: boolean;
  args: Record<string, unknown>;
  errors: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function matchesType(value: unknown, type: string): boolean {
  if (type === "string") return typeof value === "string";
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "boolean") return typeof value === "boolean";
  if (type === "array") return Array.isArray(value);
  if (type === "object") return isRecord(value);
  return false;
}

export function validateToolCall(definition: ToolDefinitionLike, rawArgs: unknown): ToolValidationResult {
  const errors: string[] = [];
  if (!isRecord(rawArgs)) return { valid: false, args: {}, errors: ["Arguments must be a JSON object."] };
  const properties = definition.parameters.properties ?? {};
  // Models often send numbers/booleans/arrays as strings ("5", "true", "[\"a\"]"): accept those safely
  // instead of failing the call, but only when the conversion is exact.
  const args: Record<string, unknown> = { ...rawArgs };
  for (const [name, value] of Object.entries(args)) {
    const property = properties[name];
    if (!property || typeof value !== "string") continue;
    const trimmed = value.trim();
    if (property.type === "number" && trimmed !== "" && Number.isFinite(Number(trimmed))) args[name] = Number(trimmed);
    else if (property.type === "boolean" && /^(true|false)$/i.test(trimmed)) args[name] = trimmed.toLowerCase() === "true";
    else if (property.type === "array" && trimmed.startsWith("[")) {
      try { const parsed = JSON.parse(trimmed); if (Array.isArray(parsed)) args[name] = parsed; } catch { /* reported below as a type error */ }
    }
  }
  const required = definition.parameters.required ?? [];

  for (const name of required) {
    if (!(name in args) || args[name] === undefined || args[name] === null || args[name] === "") {
      errors.push(`Missing required argument: ${name}.`);
    }
  }
  if (definition.parameters.additionalProperties === false) {
    for (const name of Object.keys(args)) {
      if (!(name in properties)) errors.push(`Unexpected argument: ${name}.`);
    }
  }
  for (const [name, value] of Object.entries(args)) {
    const property = properties[name];
    if (!property || value === null || value === undefined) continue;
    if (!matchesType(value, property.type)) {
      errors.push(`Argument ${name} must be of type ${property.type}.`);
      continue;
    }
    if (property.type === "array" && property.items?.type === "string" && !(value as unknown[]).every((item) => typeof item === "string")) {
      errors.push(`Argument ${name} must contain only strings.`);
    }
    if (property.enum && property.enum.length > 0 && !property.enum.includes(value as string | number)) {
      errors.push(`Argument ${name} must be one of: ${property.enum.join(", ")}.`);
    }
    if (property.type === "number" && typeof value === "number") {
      if (typeof property.minimum === "number" && value < property.minimum) errors.push(`Argument ${name} must be at least ${property.minimum}.`);
      if (typeof property.maximum === "number" && value > property.maximum) errors.push(`Argument ${name} must be at most ${property.maximum}.`);
    }
    if (property.type === "string" && typeof value === "string") {
      if (typeof property.minLength === "number" && value.length < property.minLength) errors.push(`Argument ${name} must have at least ${property.minLength} characters.`);
      if (typeof property.maxLength === "number" && value.length > property.maxLength) errors.push(`Argument ${name} must have at most ${property.maxLength} characters.`);
    }
  }
  return { valid: errors.length === 0, args, errors };
}

export interface ToolVerificationResult {
  verified: boolean;
  /** True when the evidence is genuine but incomplete (shortened, more pages/files exist). Never a full verification. */
  partial?: boolean;
  summary: string;
}

/** Result state used in model context and cards: "verified" | "partial" | "failed". */
export function verificationStatus(toolName: string, result: unknown): "verified" | "partial" | "failed" {
  const check = verifyToolResult(toolName, result);
  return !check.verified ? "failed" : check.partial ? "partial" : "verified";
}

export function verifyToolResult(toolName: string, result: unknown): ToolVerificationResult {
  if (!isRecord(result)) return { verified: false, summary: "The tool returned no structured result." };
  if (result.ok === false || typeof result.error === "string") {
    return { verified: false, summary: typeof result.error === "string" ? result.error.slice(0, 240) : "The tool reported an error." };
  }
  const evidenceChecks: Record<string, () => boolean> = {
    web_fetch_url: () => typeof result.url === "string" && typeof result.content === "string" && result.content.trim().length > 0,
    wikipedia_search: () => Array.isArray(result.results),
    github_read_file: () => typeof result.repository === "string" && typeof result.path === "string" && typeof result.content === "string",
    github_read_files: () => typeof result.repository === "string" && Array.isArray(result.files),
    github_list_files: () => typeof result.repository === "string" && Array.isArray(result.files),
    github_public_repo: () => typeof result.repository === "string" && (result.kind === "overview" || result.kind === "directory" || result.kind === "file"),
    github_search_repositories: () => typeof result.query === "string" && Array.isArray(result.repositories),
    supabase_list_projects: () => Array.isArray(result.projects),
    supabase_list_tables: () => isRecord(result.project) && Array.isArray(result.tables),
    supabase_describe_table: () => isRecord(result.project) && typeof result.table === "string" && Array.isArray(result.columns),
    supabase_read_rows: () => isRecord(result.project) && typeof result.table === "string" && Array.isArray(result.rows),
    vercel_list_projects: () => Array.isArray(result.projects),
    vercel_list_deployments: () => isRecord(result.project) && Array.isArray(result.deployments),
    tavily_web_research: () => typeof result.query === "string" && Array.isArray(result.sources),
    kyvorix_run_development_tasks: () => isRecord(result.job) && typeof result.job.id === "string",
    kyvorix_get_development_task_status: () => isRecord(result.job) && typeof result.job.id === "string" && Array.isArray(result.steps),
  };
  const check = evidenceChecks[toolName];
  // Fail closed: a tool with no evidence contract can never be reported as verified.
  if (!check) return { verified: false, summary: "This tool has no evidence contract, so its result cannot be treated as verified." };
  if (!check()) return { verified: false, summary: "The provider responded, but the required evidence fields were missing." };
  const incomplete = result.truncated === true || result.hasMore === true
    || (Array.isArray(result.incompletePaths) && result.incompletePaths.length > 0)
    || (toolName === "kyvorix_get_development_task_status" && result.finished === false);
  if (incomplete) {
    return { verified: true, partial: true, summary: toolName === "kyvorix_get_development_task_status" && result.finished === false
      ? "The task is still running: this is a progress snapshot, not a final result."
      : "The tool returned genuine but incomplete (shortened or paged) evidence." };
  }
  return { verified: true, summary: "The tool returned a structured result that passed the server verification guard." };
}
