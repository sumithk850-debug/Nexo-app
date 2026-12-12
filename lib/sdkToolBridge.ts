// KYVORIX AI — bridge from KYVORIX tool definitions to AI SDK tools. Pure (no server imports) so it can be tested
// against the SDK's own mock model. The executor is injected: in production it is runGuardedNativeTool.

import { jsonSchema, tool, type ToolSet } from "ai";
import type { ToolDefinitionLike } from "./toolCallGuard";

export interface BridgedCall {
  toolCallId: string;
  name: string;
  input: unknown;
  signal?: AbortSignal;
}

export type BridgeExecutor = (call: BridgedCall) => Promise<unknown>;

export function bridgeToSdkTools(definitions: ToolDefinitionLike[], execute: BridgeExecutor): ToolSet {
  const tools: ToolSet = {};
  for (const definition of definitions) {
    tools[definition.name] = tool({
      description: definition.description,
      // The existing JSON schemas stay the single source of truth; the SDK only forwards them to the provider.
      inputSchema: jsonSchema(definition.parameters as unknown as Parameters<typeof jsonSchema>[0]),
      execute: async (input, options) => execute({ toolCallId: options.toolCallId, name: definition.name, input, signal: options.abortSignal }),
    });
  }
  return tools;
}
