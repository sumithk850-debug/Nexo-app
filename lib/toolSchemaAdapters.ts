// KYVORIX AI — provider schema adapters for tool definitions.
// Gemini uses its own upper-case schema dialect. The server validates every argument itself
// (lib/toolCallGuard.ts), so the adapter only needs to pass along what Gemini understands.

import type { ToolPropertyLike } from "./toolCallGuard";

type GeminiType = "STRING" | "NUMBER" | "INTEGER" | "BOOLEAN" | "ARRAY" | "OBJECT";

export interface GeminiProperty {
  type: GeminiType;
  description?: string;
  enum?: string[];
  items?: { type: GeminiType };
  minimum?: number;
  maximum?: number;
}

function geminiType(type: string | undefined): GeminiType {
  const upper = String(type ?? "string").toUpperCase();
  return (["STRING", "NUMBER", "INTEGER", "BOOLEAN", "ARRAY", "OBJECT"] as const).includes(upper as GeminiType) ? upper as GeminiType : "STRING";
}

export function toGeminiProperty(schema: ToolPropertyLike): GeminiProperty {
  const type = geminiType(schema.type);
  const property: GeminiProperty = { type };
  if (schema.description) property.description = schema.description;
  if (type === "ARRAY") property.items = { type: geminiType(schema.items?.type) };
  if (type === "STRING" && Array.isArray(schema.enum) && schema.enum.length > 0) property.enum = schema.enum.map(String);
  if (type === "NUMBER" || type === "INTEGER") {
    if (typeof schema.minimum === "number") property.minimum = schema.minimum;
    if (typeof schema.maximum === "number") property.maximum = schema.maximum;
  }
  return property;
}
