import "server-only";
import { createHash } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin.server";
import { resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import { mapMcpToolDefinition, originalMcpToolName } from "@/lib/githubMcpSchema";
import type { NativeToolDefinition } from "@/lib/nativeToolDefinitions";

const ENDPOINT = "https://api.githubcopilot.com/mcp/";
const TOOL_CACHE_TTL_MS = 60_000;
const FAILED_DISCOVERY_TTL_MS = 15_000;
const toolCache = new Map<string, { expiresAt: number; definitions: NativeToolDefinition[] }>();
const failedDiscoveryCache = new Map<string, number>();

function requestSignal(parent?: AbortSignal, timeoutMs = 18_000): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException("GitHub MCP request timed out.", "TimeoutError")), timeoutMs);
  const abort = () => controller.abort(parent?.reason);
  if (parent?.aborted) abort();
  else parent?.addEventListener("abort", abort, { once: true });
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timeout);
      parent?.removeEventListener("abort", abort);
    },
  };
}

async function githubCredential(userId: string) {
  const { data, error } = await getSupabaseAdmin().from("github_connections")
    .select("selected_repo, installation_id, access_token").eq("user_id", userId).maybeSingle();
  if (error || !data?.selected_repo || !(data.installation_id || data.access_token)) {
    throw new Error("GitHub is not connected to a selected repository.");
  }
  const credential = await resolveGithubConnectionCredential({
    installationId: data.installation_id,
    encryptedOAuthToken: data.access_token,
  });
  if (!credential) throw new Error("GitHub needs to be reconnected before MCP tools can be used.");
  return { repository: data.selected_repo, token: credential.token };
}

async function withClient<T>(
  token: string,
  signal: AbortSignal | undefined,
  work: (client: Client) => Promise<T>,
  timeoutMs = 18_000,
): Promise<T> {
  const request = requestSignal(signal, timeoutMs);
  const transport = new StreamableHTTPClientTransport(new URL(ENDPOINT), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-MCP-Toolsets": "all",
        "X-MCP-Readonly": "true",
        "X-MCP-Lockdown": "true",
      },
      signal: request.signal,
      cache: "no-store",
    },
  });
  const client = new Client({ name: "kyvorix-ai", version: "1.0.0" });
  try {
    await client.connect(transport);
    return await work(client);
  } finally {
    request.dispose();
    await transport.terminateSession().catch(() => undefined);
    await client.close().catch(() => undefined);
  }
}

/** Discover every toolset exposed by GitHub's official remote MCP server, with server-enforced read-only mode. */
export async function getGitHubMcpToolDefinitions(userId: string): Promise<NativeToolDefinition[]> {
  const { repository, token } = await githubCredential(userId);
  const tokenFingerprint = createHash("sha256").update(token).digest("hex").slice(0, 16);
  const key = userId + ":" + repository + ":" + tokenFingerprint;
  const cached = toolCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.definitions;
  const failedUntil = failedDiscoveryCache.get(key);
  if (failedUntil && failedUntil > Date.now()) return [];
  if (failedUntil) failedDiscoveryCache.delete(key);
  try {
    const definitions = await withClient(token, undefined, async (client) => {
      const response = await client.listTools();
      return response.tools.map((tool) => mapMcpToolDefinition({
        name: tool.name, description: tool.description, inputSchema: tool.inputSchema,
      })).filter((tool): tool is NativeToolDefinition => Boolean(tool));
    }, 8_000);
    failedDiscoveryCache.delete(key);
    if (toolCache.size >= 100) {
      const oldest = toolCache.keys().next().value;
      if (oldest) toolCache.delete(oldest);
    }
    toolCache.set(key, { expiresAt: Date.now() + TOOL_CACHE_TTL_MS, definitions });
    return definitions;
  } catch (error) {
    failedDiscoveryCache.set(key, Date.now() + FAILED_DISCOVERY_TTL_MS);
    console.warn("[github-mcp] Discovery failed; native GitHub tools remain enabled.", error instanceof Error ? error.message : "unknown error");
    return [];
  }
}

export async function callGitHubMcpTool(
  userId: string, exposedName: string, args: Record<string, unknown>, signal?: AbortSignal,
): Promise<unknown> {
  const originalName = originalMcpToolName(exposedName);
  if (!originalName) throw new Error("This GitHub MCP tool name is invalid.");
  const { token } = await githubCredential(userId);
  return withClient(token, signal, async (client) => {
    const result = await client.callTool({ name: originalName, arguments: args });
    const blocks: unknown[] = Array.isArray(result.content) ? result.content : [];
    const textBlocks = blocks.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const block = item as { type?: unknown; text?: unknown };
      return block.type === "text" && typeof block.text === "string" ? [block.text] : [];
    });
    if (result.isError) {
      return { ok: false, error: textBlocks.join("\n").slice(0, 1_000) || "GitHub MCP reported that the operation failed." };
    }
    if (result.structuredContent) return { ok: true, result: result.structuredContent };
    return { ok: true, content: textBlocks.slice(0, 20).map((item) => item.slice(0, 8_000)) };
  });
}
