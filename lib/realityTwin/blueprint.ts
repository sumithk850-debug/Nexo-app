import type {TwinModel,TwinScenario,TwinSimulationResult} from "./engine";
import type {RequirementInput,RequirementsAnalysis} from "./requirements";
import type {ObservatoryFinding,ScaleProjection} from "./observatories";
export type TwinBlueprint={title:string;generatedAt:string;sections:Array<{heading:string;body:string}>;markdown:string};
export function generateTwinBlueprint(input:RequirementInput,model:TwinModel,scenarios:TwinScenario[],analysis:RequirementsAnalysis,security:ObservatoryFinding[],scale:ScaleProjection,result?:TwinSimulationResult):TwinBlueprint{
 const actors=input.actors.length?input.actors.map((v)=>"- "+v).join("\n"):"- Actors not yet defined";
 const integrations=input.externalIntegrations.length?input.externalIntegrations.map((v)=>"- "+v).join("\n"):"- No external integrations declared";
 const invariants=(model.invariants||[]).map((v)=>"- "+v.description+" ("+v.path+")").join("\n")||"- No invariants defined";
 const scenarioText=scenarios.map((v)=>"- "+v.name+" ("+v.events.length+" events, seed "+v.seed+")").join("\n");
 const securityText=security.map((v)=>"- ["+v.severity.toUpperCase()+"] "+v.title+": "+v.recommendation).join("\n");
 const sections=[
  {heading:"Project overview",body:input.purpose.trim()||"Purpose not yet specified."},
  {heading:"Actors and integrations",body:"Actors:\n"+actors+"\n\nIntegrations:\n"+integrations},
  {heading:"Twin model",body:"Model: "+model.name+"\nInitial state:\n"+JSON.stringify(model.initialState,null,2)+"\n\nInvariants:\n"+invariants},
  {heading:"Scenario plan",body:scenarioText},
  {heading:"Security review",body:securityText},
  {heading:"Scale assumptions",body:"Peak concurrent users: "+scale.peakConcurrentUsers+"\nIllustrative requests/minute: "+scale.estimatedRequestsPerMinute+"\nIllustrative queue estimate: "+scale.estimatedQueuedRequests+"\n\n"+scale.assumptions.map((v)=>"- "+v).join("\n")},
  {heading:"Readiness and limitations",body:"Requirements completeness: "+analysis.completeness+"%\n"+analysis.findings.map((v)=>"- ["+v.severity.toUpperCase()+"] "+v.title+": "+v.recommendation).join("\n")+"\n\n"+analysis.assumptions.map((v)=>"- "+v).join("\n")+(result?"\n\nLatest simulation: "+result.status+" ("+result.metrics.eventsApplied+"/"+result.metrics.eventsTotal+" events applied).":"\n\nNo simulation result has been attached yet.")}
 ];
 const generatedAt=new Date().toISOString();
 const markdown="# "+(input.name.trim()||"Untitled")+" — KYVORIX Reality Twin Blueprint\n\nGenerated: "+generatedAt+"\n\n"+sections.map((v)=>"## "+v.heading+"\n\n"+v.body).join("\n\n");
 return {title:(input.name.trim()||"Untitled")+" — Reality Twin Blueprint",generatedAt,sections,markdown};
}
