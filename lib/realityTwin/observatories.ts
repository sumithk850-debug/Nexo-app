import type { RequirementInput } from "./requirements";
export type ObservatoryFinding = {id:string;severity:"info"|"low"|"medium"|"high"|"critical";title:string;detail:string;recommendation:string;confidence:"rule-based"};
export function runSecurityObservatory(input:RequirementInput):ObservatoryFinding[]{
 const findings:ObservatoryFinding[]=[],privateData=input.dataTypes.some((v)=>v!=="public");
 if(privateData&&input.authentication==="none")findings.push({id:"sec-auth-missing",severity:"critical",title:"Private data has no authentication boundary",detail:"Non-public data is declared while authentication is disabled.",recommendation:"Require authentication and enforce authorization on every server-side data operation.",confidence:"rule-based"});
 if(input.dataTypes.includes("credentials"))findings.push({id:"sec-secrets",severity:"critical",title:"Secrets require a dedicated vault boundary",detail:"Credential material is in scope; ordinary records and logs are not safe secret stores.",recommendation:"Use managed secret storage, least privilege, rotation, and redaction. Never place secrets in client code.",confidence:"rule-based"});
 if(privateData&&!input.auditLogging)findings.push({id:"sec-audit",severity:"high",title:"Sensitive access audit trail is not configured",detail:"Traceability for sensitive-data reads or changes is not specified.",recommendation:"Define privacy-aware audit events and restrict access to audit records.",confidence:"rule-based"});
 if(!input.rateLimiting)findings.push({id:"sec-rate",severity:"medium",title:"Rate limiting is not specified",detail:"Automated abuse and accidental traffic bursts are not addressed.",recommendation:"Add per-account and per-route limits with safe backpressure.",confidence:"rule-based"});
 if(input.authentication==="optional")findings.push({id:"sec-optional-auth",severity:"medium",title:"Optional authentication needs route separation",detail:"Public and private routes need explicit access declarations.",recommendation:"Classify every route as public, authenticated, or role-restricted.",confidence:"rule-based"});
 if(!findings.length)findings.push({id:"sec-baseline",severity:"info",title:"No configuration rule was triggered",detail:"This is not proof that the application is secure.",recommendation:"Validate with code review, dependency checks, and authorized security testing.",confidence:"rule-based"});
 return findings;
}
export type ScaleProjection={peakConcurrentUsers:number;estimatedRequestsPerMinute:number;illustrativeWorkerSlots:number;estimatedQueuedRequests:number;queuePressure:"low"|"moderate"|"high"|"unknown";assumptions:string[]};
export function projectScale(input:RequirementInput):ScaleProjection{
 const peak=Math.max(0,Math.floor(input.peakConcurrentUsers||0)),requestsPerUserPerMinute=2,illustrativeWorkerSlots=10;
 const estimatedRequestsPerMinute=peak*requestsPerUserPerMinute,estimatedQueuedRequests=Math.max(0,estimatedRequestsPerMinute-illustrativeWorkerSlots);
 const queuePressure=peak===0?"unknown":estimatedQueuedRequests===0?"low":estimatedQueuedRequests<=50?"moderate":"high";
 return {peakConcurrentUsers:peak,estimatedRequestsPerMinute,illustrativeWorkerSlots,estimatedQueuedRequests,queuePressure,assumptions:["Planning-only estimate: two requests per concurrent user per minute.","Ten worker slots are illustrative, not a measurement of the hosting plan.","No latency, database capacity, CPU, memory, or vendor quota is inferred.","Load-test with representative data before deployment or capacity decisions."]};
}
