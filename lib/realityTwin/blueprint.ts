import type {TwinModel,TwinScenario,TwinSimulationResult} from "./engine";
import type {RequirementInput,RequirementsAnalysis} from "./requirements";
import type {ObservatoryFinding,ScaleProjection} from "./observatories";
export type BlueprintCheck={id:string;passed:boolean;detail:string};
export type TwinBlueprint={title:string;generatedAt:string;sections:Array<{heading:string;body:string}>;markdown:string;verification:BlueprintCheck[]};
export function generateTwinBlueprint(input:RequirementInput,model:TwinModel,scenarios:TwinScenario[],analysis:RequirementsAnalysis,security:ObservatoryFinding[],scale:ScaleProjection,result?:TwinSimulationResult):TwinBlueprint{
 const actors=input.actors.length?input.actors.map((v)=>"- "+v).join("\n"):"- Actors not yet defined";
 const integrations=input.externalIntegrations.length?input.externalIntegrations.map((v)=>"- "+v).join("\n"):"- No external integrations declared";
 const invariants=(model.invariants||[]).map((v)=>"- "+v.description+" ("+v.path+")").join("\n")||"- No invariants defined";
 const scenarioText=scenarios.map((v)=>"- "+v.name+" ("+v.events.length+" events, seed "+v.seed+")").join("\n");
 const securityText=security.map((v)=>"- ["+v.severity.toUpperCase()+"] "+v.title+": "+v.recommendation).join("\n");
 const scenarioIds=scenarios.map((v)=>v.id);
 const verification:BlueprintCheck[]=[
  {id:"project-identity",passed:Boolean(input.name.trim()&&model.id&&model.name),detail:"Project and twin model have stable identities."},
  {id:"scenario-identities",passed:scenarioIds.length>0&&new Set(scenarioIds).size===scenarioIds.length,detail:"Scenario identifiers are present and unique."},
  {id:"scenario-seeds",passed:scenarios.every((v)=>Number.isSafeInteger(v.seed)),detail:"Every scenario has a reproducible integer seed."},
  {id:"model-invariants",passed:Boolean(model.invariants?.length),detail:"At least one explicit model invariant is defined."},
  {id:"requirements-reviewed",passed:analysis.completeness>=75,detail:"Structured requirements completeness is at least 75%."},
  {id:"critical-requirements",passed:!analysis.findings.some((v)=>v.severity==="critical"),detail:"No critical requirements finding remains unresolved."},
  {id:"critical-security",passed:!security.some((v)=>v.severity==="critical"),detail:"No critical security configuration finding remains unresolved."}
 ];
 const sections=[
  {heading:"Project overview",body:input.purpose.trim()||"Purpose not yet specified."},
  {heading:"Actors and integrations",body:"Actors:\n"+actors+"\n\nIntegrations:\n"+integrations},
  {heading:"Twin model",body:"Model: "+model.name+"\nInitial state:\n"+JSON.stringify(model.initialState,null,2)+"\n\nInvariants:\n"+invariants},
  {heading:"Scenario plan",body:scenarioText},
  {heading:"Logical data model (draft)",body:[
    "User (id, role, status)",
    ...(input.authentication !== "none" ? ["Session (id, user_id, expires_at)"] : []),
    ...(input.dataTypes.some((v)=>v!=="public") ? ["ProtectedRecord (id, owner_id, classification, created_at)"] : []),
    ...(input.auditLogging ? ["AuditEvent (id, actor_id, action, resource_type, resource_id, created_at)"] : []),
    ...(input.externalIntegrations.length ? ["IntegrationJob (id, provider, status, idempotency_key, attempts)"] : [])
  ].map((v)=>"- "+v).join("\n")+"\n\nDraft only: confirm entity attributes, retention, ownership, and RLS policies before creating migrations."},
  {heading:"Entity relationship diagram (draft)",body:"```mermaid\nerDiagram\n  USER ||--o{ SESSION : owns\n  USER ||--o{ PROTECTED_RECORD : owns\n  USER ||--o{ AUDIT_EVENT : performs\n  INTEGRATION_JOB }o--|| USER : requested_by\n```\n\nOptional entities depend on selected authentication, data classification, audit, and integration requirements."},
  {heading:"API contract outline (draft)",body:[
    "- GET /api/health — service readiness and dependency status",
    ...(input.authentication!=="none" ? ["- GET /api/me — authenticated caller profile"] : []),
    ...(input.externalIntegrations.length ? ["- POST /api/integration-jobs — enqueue an authorized integration task"] : []),
    "- GET /api/jobs/:id — read job status with owner authorization",
    "- GET /api/observability — restricted operational metrics"
  ].join("\n")+"\n\nThese are design proposals, not verified routes in the current application."},
  {heading:"Architecture and workflow diagrams",body:"\u0060\u0060\u0060mermaid\nflowchart LR\n  Client[Web Client] --> App[Application API]\n  App --> Auth[Authentication and Authorization]\n  App --> DB[(Database)]\n  App --> Queue[Job Queue]\n  Queue --> Worker[Background Worker]\n  Worker --> Ext[External Integrations]\n\u0060\u0060\u0060\n\n\u0060\u0060\u0060mermaid\nsequenceDiagram\n  actor U as User\n  participant A as App\n  participant Q as Queue\n  participant W as Worker\n  U->>A: Submit request\n  A->>A: Authenticate and authorize\n  A->>Q: Enqueue idempotent job\n  Q->>W: Deliver job\n  W-->>A: Report outcome\n  A-->>U: Return status\n\u0060\u0060\u0060"},
  {heading:"Security review",body:securityText},
  {heading:"Blueprint verification",body:verification.map((v)=>(v.passed?"[PASS] ":"[REVIEW] ")+v.id+": "+v.detail).join("\n")+"\n\nThese checks validate blueprint structure and declared inputs only; they do not certify deployed software."},
  {heading:"Scale assumptions",body:"Peak concurrent users: "+scale.peakConcurrentUsers+"\nIllustrative requests/minute: "+scale.estimatedRequestsPerMinute+"\nIllustrative queue estimate: "+scale.estimatedQueuedRequests+"\n\n"+scale.assumptions.map((v)=>"- "+v).join("\n")},
  {heading:"Developer integration checklist",body:[
    "- Review the generated model and approve the entity ownership boundaries.",
    "- Map proposed entities to the existing database schema before creating migrations.",
    "- Define and test authorization and row-level security for every private resource.",
    "- Convert API outline items into versioned route contracts and request/response schemas.",
    "- Add unit, integration, regression, and authorized browser tests.",
    "- Run representative load tests and validate measured resource limits.",
    "- Require explicit human approval before file writes, GitHub push, merge, or deployment."
  ].join("\n")},
  {heading:"Readiness and limitations",body:"Requirements completeness: "+analysis.completeness+"%\n"+analysis.findings.map((v)=>"- ["+v.severity.toUpperCase()+"] "+v.title+": "+v.recommendation).join("\n")+"\n\n"+analysis.assumptions.map((v)=>"- "+v).join("\n")+(result?"\n\nLatest simulation: "+result.status+" ("+result.metrics.eventsApplied+"/"+result.metrics.eventsTotal+" events applied).":"\n\nNo simulation result has been attached yet.")}
 ];
 const generatedAt=new Date().toISOString();
 const markdown="# "+(input.name.trim()||"Untitled")+" — KYVORIX Reality Twin Blueprint\n\nGenerated: "+generatedAt+"\n\n"+sections.map((v)=>"## "+v.heading+"\n\n"+v.body).join("\n\n");
 return {title:(input.name.trim()||"Untitled")+" — Reality Twin Blueprint",generatedAt,sections,markdown,verification};
}
