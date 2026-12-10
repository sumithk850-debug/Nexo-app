import type { TwinScenario } from "./engine";

export type FailureCategory = "dependency" | "capacity" | "data" | "identity" | "recovery";
export type FailureCase = {
  id: string;
  category: FailureCategory;
  title: string;
  trigger: string;
  expectedSignal: string;
  containment: string;
  recovery: string;
  severity: "low" | "medium" | "high" | "critical";
};

export const failureCatalog: FailureCase[] = [
  { id:"dependency-timeout",category:"dependency",title:"External service timeout",trigger:"An integration does not respond within its configured timeout.",expectedSignal:"Timeout metric and correlated error event.",containment:"Apply bounded timeouts, circuit breaking, and bounded retries.",recovery:"Restore dependency and replay only safe idempotent operations.",severity:"high" },
  { id:"worker-backlog",category:"capacity",title:"Worker queue backlog",trigger:"Incoming work exceeds worker throughput.",expectedSignal:"Queue depth and oldest-job age increase.",containment:"Apply backpressure, per-user quotas, and queue limits.",recovery:"Drain safely while preserving job ordering and idempotency.",severity:"medium" },
  { id:"database-unavailable",category:"data",title:"Database unavailable",trigger:"Application cannot establish a database connection.",expectedSignal:"Connection errors and failed readiness check.",containment:"Fail closed for writes; do not silently claim persistence.",recovery:"Restore database connectivity and verify consistency before resuming.",severity:"critical" },
  { id:"authorization-mismatch",category:"identity",title:"Authorization rule mismatch",trigger:"A request lacks the required role or ownership boundary.",expectedSignal:"Access-denied audit event without exposing protected data.",containment:"Deny by default and enforce ownership on the server.",recovery:"Correct the policy and re-test both allowed and denied cases.",severity:"critical" },
  { id:"backup-restore-gap",category:"recovery",title:"Backup restore gap",trigger:"A backup exists but restore steps have not been tested.",expectedSignal:"Restore drill fails or recovery objective is unknown.",containment:"Keep destructive operations gated until restore readiness is confirmed.",recovery:"Run a controlled restore drill and document RPO/RTO evidence.",severity:"high" },
];

export function buildFailureScenario(failure: FailureCase, seed = 9101): TwinScenario {
  return {
    id: "failure-" + failure.id,
    name: failure.title,
    seed,
    events: [
      { id:"trigger",at:1,type:"failure",note:failure.trigger,severity:failure.severity==="critical"||failure.severity==="high"?"high":"medium" },
      { id:"health-state",at:2,type:"set",path:"serviceHealthy",value:false,note:"Represent the affected service as unhealthy in this scenario." },
      { id:"signal",at:3,type:"assert",path:"serviceHealthy",operator:"eq",value:false,note:"Verify the failure signal is observable." },
    ],
  };
}
