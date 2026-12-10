import type { TwinModel, TwinInvariant, TwinState } from "./engine";

export type RequirementInput = {
  name: string; purpose: string; actors: string[];
  expectedUsers: number; peakConcurrentUsers: number;
  dataTypes: Array<"public" | "personal" | "financial" | "health" | "credentials">;
  authentication: "required" | "optional" | "none";
  externalIntegrations: string[];
  backupEnabled: boolean; auditLogging: boolean; rateLimiting: boolean;
  deploymentEnvironment: "managed" | "self-hosted" | "unknown";
};
export type RequirementFinding = {
  id: string; area: "clarity" | "security" | "reliability" | "scale";
  severity: "info" | "warning" | "critical"; title: string; detail: string; recommendation: string;
};
export type RequirementsAnalysis = {
  normalizedName: string; actorCount: number; integrationCount: number;
  completeness: number; findings: RequirementFinding[]; assumptions: string[];
};
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function analyzeRequirements(input: RequirementInput): RequirementsAnalysis {
  const findings: RequirementFinding[] = [];
  const name = input.name.trim(), purpose = input.purpose.trim();
  const actors = [...new Set(input.actors.map((v) => v.trim()).filter(Boolean))];
  const integrations = [...new Set(input.externalIntegrations.map((v) => v.trim()).filter(Boolean))];
  const users = clamp(Number.isFinite(input.expectedUsers) ? Math.floor(input.expectedUsers) : 0, 0, 100_000_000);
  const concurrent = clamp(Number.isFinite(input.peakConcurrentUsers) ? Math.floor(input.peakConcurrentUsers) : 0, 0, 100_000_000);
  if (!name) findings.push({ id:"req-name",area:"clarity",severity:"critical",title:"Project name is missing",detail:"The twin has no stable project identity.",recommendation:"Provide a short project name." });
  if (purpose.length < 24) findings.push({ id:"req-purpose",area:"clarity",severity:"warning",title:"Purpose needs more detail",detail:"The purpose is too short to derive meaningful workflows.",recommendation:"Describe the user problem, expected outcome, and main workflow." });
  if (!actors.length) findings.push({ id:"req-actors",area:"clarity",severity:"warning",title:"No actors defined",detail:"User roles and system actors are not represented.",recommendation:"Add visitor, member, administrator, and worker roles as relevant." });
  if (concurrent > users && users > 0) findings.push({ id:"req-concurrency",area:"scale",severity:"warning",title:"Concurrency exceeds total users",detail:"Peak concurrency cannot exceed the expected user population.",recommendation:"Correct both estimates." });
  if (input.authentication === "none" && input.dataTypes.some((v) => v !== "public")) findings.push({ id:"req-auth",area:"security",severity:"critical",title:"Private data without authentication",detail:"Selected data classes require an access-control design.",recommendation:"Define authentication and authorization before implementation." });
  if (input.dataTypes.includes("credentials")) findings.push({ id:"req-secrets",area:"security",severity:"critical",title:"Credential data is in scope",detail:"Secrets require dedicated storage, rotation, and access boundaries.",recommendation:"Never store raw credentials in ordinary tables or logs." });
  if (input.dataTypes.some((v) => v !== "public") && !input.auditLogging) findings.push({ id:"req-audit",area:"security",severity:"warning",title:"Audit trail is not enabled",detail:"Sensitive-data access may be difficult to investigate.",recommendation:"Define a minimal, privacy-aware audit event policy." });
  if (!input.backupEnabled) findings.push({ id:"req-backup",area:"reliability",severity:"warning",title:"Backup strategy is undefined",detail:"Recovery objectives cannot be evaluated without a backup plan.",recommendation:"Specify backup frequency, retention, and restore testing." });
  if (concurrent >= 1000 && !input.rateLimiting) findings.push({ id:"req-rate-limit",area:"scale",severity:"warning",title:"High concurrency without rate limits",detail:"Traffic spikes may overwhelm shared resources.",recommendation:"Model per-user limits and queue backpressure." });
  if (integrations.length && !input.auditLogging) findings.push({ id:"req-integrations",area:"reliability",severity:"info",title:"Integration observability needs definition",detail:"External dependency failures may be hard to trace.",recommendation:"Track integration health, retry policy, and correlation IDs." });
  const checks = [Boolean(name),purpose.length>=24,actors.length>0,users>0,concurrent>0&&concurrent<=users,input.authentication!=="none"||input.dataTypes.every((v)=>v==="public"),input.backupEnabled,input.dataTypes.every((v)=>v==="public")||input.auditLogging];
  return {
    normalizedName:name.replace(/\s+/g," "),actorCount:actors.length,integrationCount:integrations.length,
    completeness:Math.round(checks.filter(Boolean).length/checks.length*100),findings,
    assumptions:["All estimates are user-supplied planning inputs, not production telemetry.","Security findings are configuration checks, not a penetration test or compliance certification.","Scale projections require measured workload and infrastructure capacity before production decisions."]
  };
}
export function buildTwinModelFromRequirements(input: RequirementInput): TwinModel {
  const initialState: TwinState = { activeUsers:0,queuedJobs:0,requestCount:0,errorCount:0,serviceHealthy:true,authEnabled:input.authentication==="required",backupsEnabled:input.backupEnabled };
  const invariants: TwinInvariant[] = [
    {id:"queue-nonnegative",path:"queuedJobs",operator:"gte",value:0,description:"Queue depth never becomes negative"},
    {id:"users-nonnegative",path:"activeUsers",operator:"gte",value:0,description:"Active user count never becomes negative"},
    {id:"errors-nonnegative",path:"errorCount",operator:"gte",value:0,description:"Error count never becomes negative"}
  ];
  if(input.authentication==="required"&&input.dataTypes.some((v)=>v!=="public")) invariants.push({id:"auth-enabled",path:"authEnabled",operator:"truthy",description:"Authentication is enabled for non-public data"});
  const slug=input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48)||"untitled";
  return {id:"twin-"+slug,name:input.name.trim()||"Untitled Web Application",initialState,invariants};
}
