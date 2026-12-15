import assert from "node:assert/strict";
import { mapMcpPropertySchema, mapMcpToolDefinition, originalMcpToolName, isMcpWriteToolName, isSupportedGitHubMcpWriteToolName } from "../lib/githubMcpSchema";
import { catalogEntry, isCataloguedTool } from "../lib/toolCatalog";
import { validateToolCall, verifyToolResult } from "../lib/toolCallGuard";
import { toGeminiProperty } from "../lib/toolSchemaAdapters";
import { toGeminiTools } from "../lib/nativeToolDefinitions";

const sample = mapMcpToolDefinition({
  name: "pull_request_read",
  description: "Read a pull request.",
  inputSchema: {
    type: "object",
    properties: {
      owner: { type: "string", description: "Repository owner." },
      pullNumber: { type: "integer", minimum: 1 },
      includeDiff: { type: "boolean" },
      labels: { type: "array", items: { type: "string" } },
      filters: { type: "object", properties: { state: { type: "string", enum: ["open", "closed"] } }, required: ["state"] },
    },
    required: ["owner", "pullNumber"],
  },
});
assert.ok(sample);
assert.equal(sample.name, "github_mcp_pull_request_read");
assert.deepEqual(sample.parameters.required, ["owner", "pullNumber"]);
assert.equal(sample.parameters.properties.pullNumber.type, "integer");
assert.equal(sample.parameters.properties.labels.items?.type, "string");
assert.deepEqual(sample.parameters.properties.filters.properties?.state.enum, ["open", "closed"]);
assert.equal(originalMcpToolName("github_mcp_pull_request_read"), "pull_request_read");
assert.equal(originalMcpToolName("github_mcp_../../escape"), null);
assert.equal(mapMcpToolDefinition({ name: "invalid tool", inputSchema: { type: "object" } }), null);

const union = mapMcpPropertySchema({ anyOf: [{ type: "string" }, { type: "integer" }] });
assert.ok(union);
const unionDefinition = { name: "union_test", description: "test", parameters: { type: "object" as const, properties: { value: union }, required: ["value"], additionalProperties: false } };
assert.equal(validateToolCall(unionDefinition, { value: 12 }).valid, true);
assert.equal(validateToolCall(unionDefinition, { value: "ok" }).valid, true);
assert.equal(validateToolCall(unionDefinition, { value: true }).valid, false);
assert.equal(toGeminiProperty(union), null, "Gemini adapter does not emit unsupported anyOf schemas");
const geminiEnvelope = toGeminiTools([{ name: "github_mcp_union_test", description: "union test", parameters: { type: "object", properties: { value: union }, required: ["value"], additionalProperties: false } }]);
assert.equal(geminiEnvelope[0].functionDeclarations[0].parameters?.properties.input_json.type, "STRING");
const openMap = mapMcpPropertySchema({ type: "object", additionalProperties: true });
assert.equal(openMap?.additionalProperties, true, "dynamic object maps remain valid for MCP tools");
assert.equal(toGeminiProperty(openMap), null, "Gemini adapter routes open-ended objects through the JSON envelope");
assert.equal(isCataloguedTool("github_mcp_pull_request_read"), true);
assert.equal(catalogEntry("github_mcp_pull_request_read")?.risk, "read_only");
assert.equal(isMcpWriteToolName("github_mcp_pull_request_read"), false);
assert.equal(isMcpWriteToolName("github_mcp_create_or_update_file"), true);
assert.equal(isMcpWriteToolName("github_mcp_push_files"), true);
assert.equal(isMcpWriteToolName("github_mcp_create_issue"), true);
assert.equal(isMcpWriteToolName("github_mcp_merge_pull_request"), true);
assert.equal(isMcpWriteToolName("github_mcp_unclassified_future_tool"), true, "unknown MCP tools fail closed as writes");
assert.equal(isSupportedGitHubMcpWriteToolName("github_mcp_push_files"), true);
assert.equal(isSupportedGitHubMcpWriteToolName("github_mcp_create_branch"), true);
assert.equal(isSupportedGitHubMcpWriteToolName("github_mcp_issue_write"), true);
assert.equal(isSupportedGitHubMcpWriteToolName("github_mcp_merge_pull_request"), true);
assert.equal(isSupportedGitHubMcpWriteToolName("github_mcp_delete_repository"), false, "repository-level destructive tools are not exposed");
assert.equal(isSupportedGitHubMcpWriteToolName("github_mcp_create_secret"), false, "secret-management tools are not exposed");
assert.equal(catalogEntry("github_mcp_create_issue")?.risk, "approval_required");
assert.equal(verifyToolResult("github_mcp_pull_request_read", { ok: true, result: { number: 12 } }).verified, true);
assert.equal(verifyToolResult("github_mcp_pull_request_read", { ok: false, error: "denied" }).verified, false);
console.log("GitHub MCP schema, catalog, validation and evidence checks passed.");
