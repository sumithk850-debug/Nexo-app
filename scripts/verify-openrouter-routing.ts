import { readFileSync } from "node:fs";
import {
  CRAFT_V3_PRO_ENGINE_CONFIG,
  CRAFT_V4_ENGINE_CONFIG,
  CODER_MODELS,
  PROVIDER_CONFIG,
  INTELLIGENCE_MODE_PROVIDER_CONFIG,
  providerForCandidate,
  candidateModelsFor,
} from "../lib/providers.server";
import { getModelToolCapability } from "../lib/modelToolCapabilities";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const expectedRoutes = {
  "nexio-1.1": { model: "particle-ai/particle-1:free", fallbacks: ["google/gemma-4-31b-it:free", "dots-studio/dots-3-note-preview:free", "google/gemma-4-26b-a4b-it:free"] },
  "spadec-3.5": { model: "gemma-4-26b-a4b-it", fallbacks: ["google/gemma-4-31b-it:free", "openai/gpt-oss-20b:free"] },
  "galex-4.0": { model: "gemma-4-31b-it", fallbacks: ["dots-studio/dots-3-note-preview:free", "nvidia/nemotron-3-super-120b-a12b:free"] },
  "brainex-10.8": { model: "openai/gpt-oss-120b", fallbacks: ["nvidia/nemotron-3-ultra-550b-a55b:free", "openai/gpt-oss-20b:free"] },
} as const;

for (const [id, expected] of Object.entries(expectedRoutes)) {
  const config = PROVIDER_CONFIG[id as keyof typeof PROVIDER_CONFIG];
  const expectedProvider = id === "spadec-3.5" || id === "galex-4.0" ? "gemini" : id === "brainex-10.8" ? "groq" : "openrouter";
  assert(config.provider === expectedProvider, `${id} provider route is incorrect`);
  assert(config.model === expected.model, `${id} primary route is incorrect`);
  assert(JSON.stringify(config.fallbackModels ?? []) === JSON.stringify(expected.fallbacks), `${id} fallback order is incorrect`);
}

assert(PROVIDER_CONFIG["craft-v3"].provider === "coder_engine", "Craft V3 must use the private engineering engine");
assert(PROVIDER_CONFIG["craft-v3"].model.length > 0, "Craft V3 primary route must be configured");
assert(JSON.stringify(PROVIDER_CONFIG["craft-v3"].geminiFallbackModels ?? []) === JSON.stringify(["gemini-3.8-flash"]), "Craft V3 Gemini fallback is incorrect");
assert(JSON.stringify(PROVIDER_CONFIG["craft-v3"].groqFallbackModels ?? []) === JSON.stringify(["openai/gpt-oss-120b"]), "Craft V3 Groq fallback is incorrect");
assert(JSON.stringify(PROVIDER_CONFIG["craft-v3"].fallbackModels ?? []) === JSON.stringify(["nvidia/nemotron-3-ultra-550b-a55b:free", "openai/gpt-oss-20b:free"]), "Craft V3 fallback order is incorrect");

for (const id of ["nexio-1.1", "spadec-3.5", "galex-4.0"]) {
  const config = PROVIDER_CONFIG[id as keyof typeof PROVIDER_CONFIG];
  assert((config.fallbackModels?.length ?? 0) > 0, `${id} must retain its legacy Coder-compatible provider fallback configuration`);
}
for (const id of ["nexio-1.1", "spadec-3.5", "galex-4.0", "brainex-10.8"]) {
  const config = INTELLIGENCE_MODE_PROVIDER_CONFIG[id as keyof typeof INTELLIGENCE_MODE_PROVIDER_CONFIG];
  if (id === "brainex-10.8") {
    assert(config.provider === "gemini" && config.model === "gemini-3.8-flash", "Max must use Gemini 3.8 Flash");
    assert(JSON.stringify(config.groqFallbackModels) === JSON.stringify(["openai/gpt-oss-120b"]), "Max must use GPT-OSS 120B as its Groq fallback");
    assert(JSON.stringify(config.fallbackModels) === JSON.stringify(["nvidia/nemotron-3-ultra-550b-a55b:free", "openai/gpt-oss-20b:free"]), "Max must retain its OpenRouter recovery candidates");
    assert(providerForCandidate(config, "openai/gpt-oss-120b") === "groq", "Max's GPT-OSS fallback must resolve to Groq");
    assert(candidateModelsFor(config)[0] === "gemini-3.8-flash" && candidateModelsFor(config)[1] === "openai/gpt-oss-120b", "Max candidate order must start with Gemini then Groq");
  } else {
    assert(config.provider === "groq" && config.model === "openai/gpt-oss-120b", `${id} must use GPT-OSS 120B through Groq`);
    assert((config.fallbackModels?.length ?? 0) === 0, `${id} must not use OpenRouter fallbacks`);
    assert(JSON.stringify(config.geminiFallbackModels) === JSON.stringify(["gemini-3.1-flash-lite"]), `${id} must fall back to Gemini 3.1 Flash-Lite`);
    assert(providerForCandidate(config, "openai/gpt-oss-120b") === "groq" && providerForCandidate(config, "gemini-3.1-flash-lite") === "gemini", `${id} candidate providers are wrong`);
    assert(JSON.stringify(candidateModelsFor(config)) === JSON.stringify(["openai/gpt-oss-120b", "gemini-3.1-flash-lite"]), `${id} candidate order must be primary then Gemini`);
  }
}
const spadec = getModelToolCapability("spadec-3.5");
assert(spadec.displayName === "Medium", "The second public mode must display Medium, not a provider model name");
const galex = getModelToolCapability("galex-4.0");
assert(galex.displayName === "Medium", "Legacy third-model IDs must resolve to the Medium display name");
assert(galex.modelId === "galex-4.0" && galex.maxRounds === 4 && galex.maxCalls === 8, "Legacy Medium mode must use the shared tool budget");
const low = getModelToolCapability("nexio-1.1");
const medium = getModelToolCapability("spadec-3.5");
const max = getModelToolCapability("brainex-10.8");
assert(low.maxRounds === medium.maxRounds && medium.maxRounds === max.maxRounds && low.maxCalls === medium.maxCalls && medium.maxCalls === max.maxCalls, "All public modes must share tool capability limits");

assert(CRAFT_V3_PRO_ENGINE_CONFIG.provider === "coder_engine", "Craft V3 Pro must use the private engineering engine");
assert(CRAFT_V3_PRO_ENGINE_CONFIG.model === PROVIDER_CONFIG["craft-v3"].model, "Craft V3 Pro must share the private engineering engine");
assert(JSON.stringify(CRAFT_V3_PRO_ENGINE_CONFIG.fallbackModels) === JSON.stringify([
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "openai/gpt-oss-20b:free",
]), "Craft V3 Pro fallback order is incorrect");

assert(CRAFT_V4_ENGINE_CONFIG.provider === "coder_engine", "Craft V4 must use the private engineering engine");
assert(CRAFT_V4_ENGINE_CONFIG.model === PROVIDER_CONFIG["craft-v3"].model, "Craft V4 must share the private engineering engine");
assert(JSON.stringify(CRAFT_V4_ENGINE_CONFIG.fallbackModels) === JSON.stringify([
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "openai/gpt-oss-20b:free",
]), "Craft V4 fallback order is incorrect");

console.log("KYVORIX model routing verification passed.");

assert(CODER_MODELS.find((model) => model.id === "craft-v3-lite")?.locked === false, "Craft V3 Lite must remain free and selectable");
assert(CODER_MODELS.find((model) => model.id === "craft-v3")?.locked === true, "Paid Craft V3 must remain locked");
assert(CODER_MODELS.find((model) => model.id === "craft-v4")?.locked === true, "Paid Craft V4 must remain locked");

const chatRoute = readFileSync("app/api/chat/route.ts", "utf8");
const chatRouting = readFileSync("lib/chatRouting.ts", "utf8");
const chatPage = readFileSync("app/page.tsx", "utf8");
assert(chatRoute.includes('const groqApiKey = process.env.GROQ_API_KEY'), "Brainex must read the Groq key only from server-side environment variables");
assert(chatRoute.includes('reasoning_effort: isCoderMode ? (answerNow ? "low" : hasToolContext ? "medium" : "high") : answerNow || modelId === "nexio-1.1" ? "low" : modelId === "spadec-3.5" || modelId === "galex-4.0" ? "medium" : "high"'), "Public modes map to low, medium and high reasoning while Coder routing retains its original behavior");
assert(chatRoute.includes("reserveIntelligenceTokens") && chatRoute.includes("finalizeIntelligenceTokens"), "Chat responses must reserve and reconcile daily token usage");
assert(chatRoute.includes('{ type: "browser_search" }') && chatRoute.includes('{ type: "code_interpreter" }'), "The unified chat engine must retain built-in browser search and code execution");
assert(chatRoute.includes("requestedLockedCoderModel"), "Server must enforce the paid Craft model lock");
assert(chatRouting.includes('coderModel === "craft-v3" || coderModel === "craft-v4"'), "Both paid Coder variants must be locked server-side");
assert(chatRouting.includes('!isCoderMode && input.modelId === "craft-v3"'), "The public Craft V3 profile must remain paid-gated");
assert(chatRoute.includes("This Craft model is locked until the Kyvorix Pro plan is available."), "Paid-model response must explain the Pro requirement");
assert(chatRouting.includes('coderModel === "craft-v3-lite"'), "Craft V3 Lite must use its dedicated Coder Agent route");
assert(chatRoute.includes('activeCoderModel === "craft-v5"'), "Craft V5 selection must remain explicit and server-side");
assert(chatRoute.includes('const quotaMode: IntelligenceMode = isCoderMode ? "coder"') && chatRoute.includes("CODER_DAILY_TOKEN_LIMIT"), "Craft V5 must use the shared 15,000-token Coder reservation");
assert(chatPage.includes("setPendingApproval({ messageId, actions, commitMessage, proposalId: data.proposalId, branchName, status: \"pending\" })") && chatPage.includes("approvalMessage: userText"), "GitHub writes must continue through the server-approved chat proposal flow");

{
  const chatRoute = readFileSync("app/api/chat/route.ts", "utf8");
  const toolLoop = readFileSync("lib/nativeTools.server.ts", "utf8");
  assert(chatRoute.includes("providerForCandidate(config, candidateModel)") && chatRoute.includes("candidateModelsFor(config)"), "Chat route must pick the provider per candidate so a Gemini fallback really calls Gemini");
  const nativeToolsRoute = readFileSync("app/api/native-tools/route.ts", "utf8");
  assert(toolLoop.includes("geminiFallbackModels") && nativeToolsRoute.includes("geminiFallbackModels: config.geminiFallbackModels"), "The tool loop must receive the Gemini fallback too");
  assert(toolLoop.includes("groqFallbackModels") && chatRoute.includes("groqFallbackModels: config.groqFallbackModels") && nativeToolsRoute.includes("groqFallbackModels: config.groqFallbackModels"), "Both native-tool entry points must receive the configured Groq fallback");
  assert(readFileSync("app/api/internal/sub-agent/route.ts", "utf8").includes("groqFallbackModels: baseConfig.groqFallbackModels"), "Internal sub-agent native tools must receive the configured Groq fallback");
}
