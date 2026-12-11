import { mapWithConcurrency, classifyAgentIntent, isToolCatalogModelSupported, selectToolCatalog } from "../lib/agentIntelligence";
import { validateToolCall, verifyToolResult } from "../lib/toolCallGuard";
import { toGeminiProperty } from "../lib/toolSchemaAdapters";
import { getModelToolCapability } from "../lib/modelToolCapabilities";
import { getToolExecutionPolicy } from "../lib/toolDocumentation";
function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
async function main() {
  const schema = { name:"lookup", description:"lookup", parameters:{type:"object" as const,additionalProperties:false,required:["url"],properties:{url:{type:"string",format:"url" as const,maxLength:200},count:{type:"integer",minimum:1,maximum:5},mode:{type:"string",enum:["a","b"]},tags:{type:"array",items:{type:"string"},maxItems:2}}}};
  assert(validateToolCall(schema,{url:"https://example.com",count:3,mode:"a",tags:["x"]}).valid,"valid schema should pass");
  assert(!validateToolCall(schema,{url:"file:///etc/passwd",count:9,mode:"x",tags:["a","b","c"],extra:true}).valid,"invalid formats/ranges/enum/items/extra keys should fail");
  assert(!verifyToolResult("unregistered_tool",{ok:true}).verified,"unknown tool must fail closed");
  const partialEvidence = verifyToolResult("github_read_file",{repository:"a/b",path:"x",content:"partial",truncated:true});
  assert(partialEvidence.verified && partialEvidence.partial && partialEvidence.completeness === "partial","truncated result must remain successful but explicitly partial");
  assert(verifyToolResult("github_read_file",{repository:"a/b",path:"x",content:"full"}).verified,"complete known evidence should pass");
  const nestedGemini = toGeminiProperty({type:"object",required:["profile"],additionalProperties:false,properties:{profile:{type:"object",required:["name"],properties:{name:{type:"string",minLength:2,maxLength:40,pattern:"^[a-z]+$"},roles:{type:"array",items:{type:"string",enum:["reader","writer"]},minItems:1,maxItems:3}}},score:{type:"integer",minimum:1,maximum:10}}});
  assert(nestedGemini.properties?.profile.properties?.name.minLength === 2,"Gemini adapter must preserve nested string constraints");
  assert(nestedGemini.properties?.profile.properties?.roles.items?.enum?.join(",") === "reader,writer","Gemini adapter must preserve nested array item enums");
  assert(nestedGemini.properties?.profile.properties?.roles.maxItems === 3,"Gemini adapter must preserve array bounds");
  assert(nestedGemini.properties?.score.maximum === 10,"Gemini adapter must preserve nested numeric bounds");
  const runnerPolicy = getToolExecutionPolicy("kyvorix_run_development_tasks");
  assert(runnerPolicy.approval === "explicit_user_approval" && runnerPolicy.defaultConcurrency === 1, "environment runner tasks must be serialized and explicitly approved");
  const readPolicy = getToolExecutionPolicy("github_read_file");
  assert(readPolicy.integration === "github" && readPolicy.operation === "read" && readPolicy.access === "connected_account", "GitHub reads must declare their integration and access scope");
  const unknownCapability = getModelToolCapability("not-registered-model");
  assert(unknownCapability.supportsToolCalling && unknownCapability.maxRounds === 2 && unknownCapability.maxCalls === 4,"unknown models receive only the conservative tool budget");
  assert(getModelToolCapability("brainex-10.8").supportsToolCalling,"registered models retain tool support");
  assert(classifyAgentIntent("please inspect my GitHub repository")==="github","GitHub intent");
  assert(classifyAgentIntent("අලුත්ම AI SDK release එක")==="web_research","Sinhala freshness intent");
  assert(classifyAgentIntent("write a short poem")==="chat","ordinary chat intent");
  assert(selectToolCatalog([{name:"github_read_file"},{name:"supabase_list_projects"},{name:"web_fetch_url"}],"inspect my GitHub repository").map(x=>x.name).join(",")==="github_read_file,web_fetch_url","catalog should retain only relevant integration tools");
  assert(isToolCatalogModelSupported("openrouter","brainex-10.8",["brainex-10.8"]),"registered provider model");
  assert(!isToolCatalogModelSupported("","unknown",[]),"unknown provider/model must fail closed");
  let active=0,max=0;
  const results=await mapWithConcurrency([1,2,3,4,5],2,async n=>{active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,2));active--;return n*2;});
  assert(max<=2 && results.join(",")==="2,4,6,8,10","bounded scheduler preserves order");
  console.log("Agent intelligence verification passed.");
}
void main();
