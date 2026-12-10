import type { RequirementInput } from "./requirements";
import type { TwinScenario } from "./engine";
export type ScenarioTemplate = { id:string; name:string; description:string; build:(input:RequirementInput)=>TwinScenario };
export const scenarioTemplates: ScenarioTemplate[] = [
 {id:"normal-journey",name:"Normal user journey",description:"A representative user session and background job lifecycle.",build:(input)=>({id:"normal-journey",name:"Normal user journey",seed:1701,events:[
  {id:"user-arrives",at:1,type:"set",path:"activeUsers",value:Math.max(1,Math.min(input.peakConcurrentUsers||1,25)),note:"A representative group of users arrives"},
  {id:"requests",at:2,type:"increment",path:"requestCount",value:Math.max(1,Math.min(input.peakConcurrentUsers||1,25)),note:"Requests are processed"},
  {id:"job-enqueue",at:3,type:"set",path:"queuedJobs",value:Math.min(5,Math.max(1,input.externalIntegrations.length)),note:"Background jobs enter the queue"},
  {id:"job-drain",at:4,type:"set",path:"queuedJobs",value:0,note:"Workers drain the queue"},
  {id:"healthy",at:5,type:"assert",path:"serviceHealthy",operator:"truthy",note:"Service health invariant"}
 ]})},
 {id:"dependency-outage",name:"External dependency outage",description:"Simulates an integration interruption and checks observability.",build:(input)=>({id:"dependency-outage",name:"External dependency outage",seed:1702,events:[
  {id:"traffic",at:1,type:"set",path:"activeUsers",value:Math.max(1,Math.min(input.peakConcurrentUsers||1,25)),note:"Users are active"},
  {id:"dependency-fails",at:2,type:"failure",note:(input.externalIntegrations[0]||"A dependency")+" becomes unavailable",severity:"high"},
  {id:"error-count",at:3,type:"increment",path:"errorCount",value:1,note:"An error is recorded"},
  {id:"error-visible",at:4,type:"assert",path:"errorCount",operator:"gte",value:1,note:"Failure is observable"}
 ]})},
 {id:"traffic-spike",name:"Traffic spike",description:"Models a simple burst using a deterministic queue estimate.",build:(input)=>{const users=Math.max(1,input.peakConcurrentUsers||input.expectedUsers||1),burst=Math.min(100000,Math.ceil(users*1.5));return{id:"traffic-spike",name:"Traffic spike",seed:1703,events:[
  {id:"burst",at:1,type:"set",path:"activeUsers",value:burst,note:"A 1.5x planning burst is applied"},
  {id:"queue",at:2,type:"set",path:"queuedJobs",value:Math.max(0,burst-Math.min(10,burst)),note:"Requests beyond ten illustrative worker slots queue"},
  {id:"queue-visible",at:3,type:"assert",path:"queuedJobs",operator:"gte",value:0,note:"Queue remains non-negative"},
  {id:"queue-target",at:4,type:"assert",path:"queuedJobs",operator:"lte",value:10,note:"Queue remains within the illustrative worker target"}
]};}},
 {id:"recovery-check",name:"Recovery readiness",description:"Checks whether the configured backup assumption is present.",build:(input)=>({id:"recovery-check",name:"Recovery readiness",seed:1704,events:[
  {id:"backup-state",at:1,type:"assert",path:"backupsEnabled",operator:"truthy",note:input.backupEnabled?"Backup assumption is enabled":"Backup assumption is missing"}
 ]})}
];
