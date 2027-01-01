import "server-only";
import { createHash } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { mapMcpToolDefinition } from "@/lib/githubMcpSchema";
import { getSupabaseConnection } from "@/lib/supabaseClient.server";
import { getVercelConnection } from "@/lib/vercelClient.server";
import { getVercelMcpToken } from "@/lib/vercelMcp.server";
import type { NativeToolDefinition } from "@/lib/nativeToolDefinitions";
import { validateToolCall } from "@/lib/toolCallGuard";
import { classifyRemoteMcpError, remoteMcpToolName, type RemoteMcpProvider, type RemoteMcpState } from "@/lib/remoteMcpNames";

/** Official hosted MCP servers. Supabase is also asked for its own read-only mode. */
const ENDPOINTS: Record<RemoteMcpProvider, string> = {
  supabase: "https://mcp.supabase.com/mcp?read_only=true&features=docs,account,database,debugging,development,functions,branching,storage",
  vercel: "https://mcp.vercel.com",
};
const LABELS: Record<RemoteMcpProvider, string> = { supabase: "Supabase", vercel: "Vercel" };
const CACHE_TTL_MS = 60_000;
const UNREACHABLE_TTL_MS = 30_000;
const REJECTED_TTL_MS = 10 * 60_000;
const MAX_CACHE = 100;

interface Discovery { expiresAt: number; state: RemoteMcpState; definitions: NativeToolDefinition[] }
const cache = new Map<string, Discovery>();

async function accessToken(provider: RemoteMcpProvider, userId: string, signal?: AbortSignal): Promise<string | null> {
  // The MCP sign-in has its own token; the ordinary Vercel connection is the fallback.
  const mcpToken = provider === "vercel" ? await getVercelMcpToken(userId) : null;
  if (mcpToken) return mcpToken;
  const connection = provider === "supabase" ? await getSupabaseConnection(userId, { signal }) : await getVercelConnection(userId, { signal });
  return connection?.accessToken ?? null;
}

async function withClient<T>(provider: RemoteMcpProvider, token: string, signal: AbortSignal | undefined, timeoutMs: number, work: (client: Client) => Promise<T>): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const limit = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const transport = new StreamableHTTPClientTransport(new URL(ENDPOINTS[provider]), {
    requestInit: { headers: { Authorization: `Bearer ${token}` }, signal: limit, cache: "no-store" },
  });
  const client = new Client({ name: "kyvorix-ai", version: "1.0.0" });
  try {
    await client.connect(transport);
    return await work(client);
  } finally {
    await transport.terminateSession().catch(() => undefined);
    await client.close().catch(() => undefined);
  }
}

async function discover(provider: RemoteMcpProvider, userId: string, fresh = false): Promise<Discovery> {
  const token = await accessToken(provider, userId, AbortSignal.timeout(8_000)).catch(() => null);
  if (!token) return { expiresAt: 0, state: "not_connected", definitions: [] };
  const key = `${provider}:${userId}:${createHash("sha256").update(token).digest("hex").slice(0, 16)}`;
  const cached = cache.get(key);
  if (!fresh && cached && cached.expiresAt > Date.now()) return cached;
  let found: Discovery;
  try {
    const definitions = await withClient(provider, token, undefined, 8_000, async (client) => {
      const response = await client.listTools();
      return response.tools.flatMap((tool) => {
        const name = `${provider}_mcp_${tool.name}`;
        if (!remoteMcpToolName(name)) return [];
        const mapped = mapMcpToolDefinition({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema });
        if (!mapped) return [];
        return [{ ...mapped, name, description: `${LABELS[provider]} MCP (read-only). ${tool.description ?? ""}`.slice(0, 700) } as NativeToolDefinition];
      });
    });
    found = { expiresAt: Date.now() + CACHE_TTL_MS, state: "connected", definitions };
  } catch (error) {
    const state = classifyRemoteMcpError(error);
    found = { expiresAt: Date.now() + (state === "rejected" ? REJECTED_TTL_MS : UNREACHABLE_TTL_MS), state, definitions: [] };
    console.warn(`[${provider}-mcp] Discovery ${state}; the built-in ${LABELS[provider]} tools stay enabled.`);
  }
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, found);
  return found;
}

/** The read tools the provider's MCP server offers this user; empty when it cannot be used. */
export async function getRemoteMcpToolDefinitions(provider: RemoteMcpProvider, userId: string): Promise<NativeToolDefinition[]> {
  return (await discover(provider, userId)).definitions;
}

/** A live check, so the assistant reports what really happened and never assumes the server works. */
export async function remoteMcpStatus(provider: RemoteMcpProvider, userId: string) {
  const { state, definitions } = await discover(provider, userId, true);
  const label = LABELS[provider];
  const notes: Record<RemoteMcpState, string> = {
    connected: `${label} MCP accepted this account. Its read tools are listed here.`,
    not_connected: `${label} is not connected to this KYVORIX account. Connect it in Settings.`,
    rejected: provider === "vercel"
      ? "Vercel MCP refused this sign-in. Ask the user to press \"Connect Vercel MCP\" on the Vercel card in Integrations. The built-in Vercel tools still work."
      : "Supabase MCP refused this sign-in token. Reconnect Supabase; the built-in Supabase tools still work.",
    unreachable: `${label} MCP could not be reached just now. The built-in ${label} tools still work.`,
  };
  return { ok: true, provider, state, tools: definitions.map((definition) => definition.name), note: notes[state] };
}

export async function callRemoteMcpTool(userId: string, exposedName: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
  const target = remoteMcpToolName(exposedName);
  if (!target) throw new Error("This MCP tool is not allow-listed.");
  let callArgs = args;
  if (typeof args.input_json === "string" && Object.keys(args).length === 1) {
    let parsed: unknown;
    try { parsed = JSON.parse(args.input_json); } catch { throw new Error("The MCP tool arguments were not valid JSON."); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("MCP arguments must be a JSON object.");
    callArgs = parsed as Record<string, unknown>;
  }
  const discovery = await discover(target.provider, userId);
  const definition = discovery.definitions.find((item) => item.name === exposedName);
  if (!definition) throw new Error(`This ${LABELS[target.provider]} MCP tool is not available for the connected account.`);
  const validation = validateToolCall(definition, callArgs);
  if (!validation.valid) throw new Error(validation.errors.slice(0, 5).join("; "));
  const token = await accessToken(target.provider, userId, signal);
  if (!token) throw new Error(`${LABELS[target.provider]} is not connected to this account.`);
  return withClient(target.provider, token, signal, 20_000, async (client) => {
    const result = await client.callTool({ name: target.name, arguments: callArgs });
    const blocks: unknown[] = Array.isArray(result.content) ? result.content : [];
    const texts = blocks.flatMap((item) => {
      const block = (item ?? {}) as { type?: unknown; text?: unknown };
      return block.type === "text" && typeof block.text === "string" ? [block.text] : [];
    });
    if (result.isError) return { ok: false, error: texts.join("\n").slice(0, 1_000) || "The MCP server reported that the request failed." };
    if (result.structuredContent) return { ok: true, result: result.structuredContent };
    const cut = texts.length > 20 || texts.some((text) => text.length > 8_000);
    return { ok: true, content: texts.slice(0, 20).map((text) => text.slice(0, 8_000)), ...(cut ? { truncated: true } : {}) };
  });
}
