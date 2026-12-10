import type { TwinSimulationResult } from "./engine";
import type { RequirementsAnalysis } from "./requirements";

export type TwinNarrativeContext = {
  requirements: Pick<RequirementsAnalysis,"completeness"|"findings">;
  simulation: Pick<TwinSimulationResult,"status"|"metrics"|"invariants">;
};
export type TwinNarrativeAdapter = (context:Readonly<TwinNarrativeContext>)=>Promise<string>;
export type TwinNarrativeResult = { narrative:string|null; deterministicStatus:TwinSimulationResult["status"]; adapterUsed:boolean };

// Optional adapter seam only. The host app must explicitly provide an AI adapter.
// This function passes a read-only summary and never accepts or returns a simulation decision.
export async function explainTwinResult(result:TwinSimulationResult,analysis:RequirementsAnalysis,adapter?:TwinNarrativeAdapter):Promise<TwinNarrativeResult>{
 if(!adapter)return {narrative:null,deterministicStatus:result.status,adapterUsed:false};
 const context:TwinNarrativeContext={
  requirements:{completeness:analysis.completeness,findings:analysis.findings.map((v)=>({...v}))},
  simulation:{status:result.status,metrics:{...result.metrics},invariants:result.invariants.map((v)=>({...v}))}
 };
 try{
  const narrative=await adapter(context);
  return {narrative:typeof narrative==="string"?narrative.slice(0,12000):null,deterministicStatus:result.status,adapterUsed:true};
 }catch{
  return {narrative:null,deterministicStatus:result.status,adapterUsed:true};
 }
}
