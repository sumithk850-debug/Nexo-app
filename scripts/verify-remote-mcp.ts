import assert from "node:assert";
import { REMOTE_MCP_READ_TOOLS, classifyRemoteMcpError, remoteMcpToolName } from "../lib/remoteMcpNames";
import { catalogEntry } from "../lib/toolCatalog";
import { verifyToolResult } from "../lib/toolCallGuard";
import { toolGroupOf } from "../lib/toolGroups";

assert.deepStrictEqual(remoteMcpToolName("supabase_mcp_list_tables"), { provider: "supabase", name: "list_tables" });
for (const name of ["supabase_mcp_execute_sql", "supabase_mcp_apply_migration", "supabase_mcp_deploy_edge_function", "vercel_mcp_buy_domain", "vercel_mcp_status", "github_mcp_list_tables"]) {
  assert.strictEqual(remoteMcpToolName(name), null, name);
}
assert.strictEqual(catalogEntry("supabase_mcp_execute_sql"), null, "unlisted MCP tools are never offered");
for (const [provider, names] of Object.entries(REMOTE_MCP_READ_TOOLS)) {
  for (const name of names) {
    const exposed = `${provider}_mcp_${name}`;
    assert.strictEqual(catalogEntry(exposed)?.risk, "read_only", exposed);
    assert.strictEqual(toolGroupOf(exposed), provider, exposed);
  }
}
assert.strictEqual(classifyRemoteMcpError({ status: 401 }), "rejected");
assert.strictEqual(classifyRemoteMcpError(new Error("Error POSTing to endpoint (HTTP 403): Forbidden")), "rejected");
assert.strictEqual(classifyRemoteMcpError(new Error("fetch failed")), "unreachable");
assert.strictEqual(verifyToolResult("vercel_mcp_list_teams", { ok: true, content: ["team"] }).verified, true);
assert.strictEqual(verifyToolResult("vercel_mcp_list_teams", { ok: true }).verified, false);
assert.strictEqual(verifyToolResult("supabase_mcp_status", { ok: true, state: "rejected", tools: [] }).verified, true);
console.log("Remote MCP checks passed: read-only allow-list, catalog, groups, refusal detection, evidence.");
