// KYVORIX AI — recursive Gemini schema adapter.
// Provider schemas are hints; validateToolCall remains the authoritative server-side guard.
import type { ToolPropertyLike } from "./toolCallGuard";

type GeminiType = "STRING" | "NUMBER" | "INTEGER" | "BOOLEAN" | "ARRAY" | "OBJECT";
export interface GeminiProperty {
  type?: GeminiType;
  anyOf?: GeminiProperty[];
  description?: string;
  enum?: string[];
  items?: GeminiProperty;
  properties?: Record<string, GeminiProperty>;
  required?: string[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  format?: string;
  additionalProperties?: boolean;
}
function geminiType(type: string | undefined): GeminiType {
  const upper = String(type ?? "string").toUpperCase();
  return (["STRING", "NUMBER", "INTEGER", "BOOLEAN", "ARRAY", "OBJECT"] as const).includes(upper as GeminiType) ? upper as GeminiType : "STRING";
}
export function toGeminiProperty(schema: ToolPropertyLike): GeminiProperty {
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants?.length) {
    return {
      ...(schema.description ? { description: schema.description } : {}),
      anyOf: variants.map(toGeminiProperty),
    };
  }
  const type = geminiType(schema.type);
  const property: GeminiProperty = { type };
  if (schema.description) property.description = schema.description;
  if (Array.isArray(schema.enum) && schema.enum.length > 0 && schema.enum.every((item) => typeof item === "string")) property.enum = schema.enum as string[];
  if (type === "ARRAY" && schema.items) property.items = toGeminiProperty(schema.items);
  if (type === "OBJECT") {
    if (schema.properties) property.properties = Object.fromEntries(Object.entries(schema.properties).map(([key, value]) => [key, toGeminiProperty(value)]));
    if (schema.required?.length) property.required = [...schema.required];
    if (schema.additionalProperties !== undefined) property.additionalProperties = schema.additionalProperties;
  }
  if (type === "NUMBER" || type === "INTEGER") {
    if (typeof schema.minimum === "number") property.minimum = schema.minimum;
    if (typeof schema.maximum === "number") property.maximum = schema.maximum;
  }
  if (type === "STRING") {
    if (typeof schema.minLength === "number") property.minLength = schema.minLength;
    if (typeof schema.maxLength === "number") property.maxLength = schema.maxLength;
    if (schema.pattern) property.pattern = schema.pattern;
    if (schema.format) property.format = schema.format;
  }
  if (type === "ARRAY") {
    if (typeof schema.minItems === "number") property.minItems = schema.minItems;
    if (typeof schema.maxItems === "number") property.maxItems = schema.maxItems;
  }
  return property;
}
