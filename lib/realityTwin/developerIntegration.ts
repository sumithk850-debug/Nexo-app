import type { TwinBlueprint } from "./blueprint";
export type DeveloperTask={id:string;title:string;description:string;status:"proposed";requiresHumanApproval:true;destructive:false};
export type DeveloperIntegrationPlan={source:"reality-twin-blueprint";approvalRequired:true;tasks:DeveloperTask[];notices:string[]};
export function createDeveloperIntegrationPlan(blueprint:TwinBlueprint):DeveloperIntegrationPlan{
 const tasks:DeveloperTask[]=[
  {id:"review-model",title:"Review the twin model",description:"Confirm actors, data ownership, state, and invariants.",status:"proposed",requiresHumanApproval:true,destructive:false},
  {id:"schema-audit",title:"Compare the draft data model with the existing database",description:"Inspect existing tables, indexes, grants, and row-level security before proposing any migration.",status:"proposed",requiresHumanApproval:true,destructive:false},
  {id:"api-contracts",title:"Review API contracts",description:"Validate proposed endpoints against existing route conventions and authorization requirements.",status:"proposed",requiresHumanApproval:true,destructive:false},
  {id:"implementation-tests",title:"Create implementation and regression tests",description:"Translate approved requirements into tests before implementation.",status:"proposed",requiresHumanApproval:true,destructive:false},
  {id:"verification",title:"Verify and report",description:"Run targeted tests and report evidence before requesting any push, merge, or deployment approval.",status:"proposed",requiresHumanApproval:true,destructive:false}
 ];
 return {source:"reality-twin-blueprint",approvalRequired:true,tasks,notices:[
  "This plan does not read or modify repository files.",
  "Existing database schema must be inspected before any migration is proposed.",
  "Human approval is required before file changes, GitHub pushes, merges, or deployments.",
  "Blueprint title: "+blueprint.title
 ]};
}
