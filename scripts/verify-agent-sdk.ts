import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generateText, stepCountIs } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { bridgeToSdkTools } from "../lib/sdkToolBridge";

const usage = { inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } };
const definitions = [{ name: "github_read_file", description: "Read a file", parameters: { type: "object" as const, properties: { path: { type: "string", description: "p" } }, required: ["path"], additionalProperties: false } }];

async function main() {
  const executed: Array<{ name: string; input: unknown }> = [];
  const tools = bridgeToSdkTools(definitions, async (call) => { executed.push({ name: call.name, input: call.input }); return { ok: true, repository: "o/r", path: (call.input as { path: string }).path, content: "hello" }; });
  assert.deepEqual(Object.keys(tools), ["github_read_file"]);

  let round = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      round += 1;
      if (round === 1) return { content: [{ type: "tool-call" as const, toolCallId: "c1", toolName: "github_read_file", input: JSON.stringify({ path: "package.json" }) }], finishReason: { unified: "tool-calls" as const, raw: undefined }, usage, warnings: [] };
      return { content: [{ type: "text" as const, text: "The file says hello." }], finishReason: { unified: "stop" as const, raw: undefined }, usage, warnings: [] };
    },
  });
  const result = await generateText({ model, prompt: "read it", tools, stopWhen: stepCountIs(4), toolCallConcurrency: 1, maxRetries: 0 });
  assert.equal(result.text, "The file says hello.");
  assert.equal(result.steps.length, 2, "tool round then answer round");
  assert.deepEqual(executed, [{ name: "github_read_file", input: { path: "package.json" } }], "the injected executor ran exactly once with the model's arguments");

  // The step limit really bounds a model that never stops calling tools.
  let loops = 0;
  const greedy = new MockLanguageModelV4({
    doGenerate: async () => { loops += 1; return { content: [{ type: "tool-call" as const, toolCallId: "c" + loops, toolName: "github_read_file", input: JSON.stringify({ path: "a" + loops }) }], finishReason: { unified: "tool-calls" as const, raw: undefined }, usage, warnings: [] }; },
  });
  const bounded = await generateText({ model: greedy, prompt: "x", tools, stopWhen: stepCountIs(3), toolCallConcurrency: 1, maxRetries: 0 });
  assert.equal(bounded.steps.length, 3, "stepCountIs bounds the loop");
  assert.equal(loops, 3);

  // Wiring contract of the production adapter.
  const adapter = readFileSync("lib/agentSdk.server.ts", "utf8");
  assert.ok(adapter.includes("runGuardedNativeTool(") && adapter.includes("bridgeToSdkTools("), "SDK tools run through the shared guarded executor");
  assert.ok(adapter.includes("toolCallConcurrency: 1") && adapter.includes("stepCountIs(") && adapter.includes("totalMs"), "bounded: sequential calls, step limit, time budget");
  assert.ok(adapter.includes("ProviderQuotaError") && adapter.includes("429"), "quota exhaustion is a typed, resumable condition");
  assert.ok(!/AI_GATEWAY|ai-gateway\.vercel\.sh/.test(adapter), "no paid gateway: free OpenRouter models only");
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  assert.equal(pkg.dependencies.ai, "7.1.5", "AI SDK is installed and pinned");
  assert.ok(pkg.dependencies["@ai-sdk/openai-compatible"] && pkg.dependencies.zod, "provider and zod are installed");
  assert.match(pkg.engines?.node ?? "", /22/, "Node version is pinned for the SDK");
  console.log("AI SDK adapter checks passed: install, bridge, bounded loop, shared executor, quota error, pinned runtime.");
}
main().catch((error) => { console.error(error); process.exit(1); });

// The model is taught the SDK loop and the tool documentation (Rev3 "tool understanding" requirement).
{
  const sdkSource = readFileSync("lib/agentSdk.server.ts", "utf8");
  assert.ok(sdkSource.includes("SDK_LOOP_GUIDANCE") && sdkSource.includes("buildToolDocumentationContext"));
  assert.ok(sdkSource.includes("system: buildMissionSystemPrompt(input.system, definitions)"));
  assert.ok(sdkSource.includes("Only read-only tools exist here"));
}
