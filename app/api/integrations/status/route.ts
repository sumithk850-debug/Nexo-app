import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { decryptIntegrationToken } from "@/lib/integrationToken.server";
import {
  createInstallationAccessToken,
  githubApiHeaders,
  isGitHubAppConfigured,
} from "@/lib/githubApp.server";
import {
  checkGithubOAuthRepositoryWrite,
  resolveGithubOAuthToken,
} from "@/lib/githubOAuth.server";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { getWikipediaEnabled } from "@/lib/wikipediaGate.server";
import { getVercelConnection, getSupabaseConnection, IntegrationTokenError } from "@/lib/integrationTokenLifecycle.server";
import { listAccessibleVercelProjects, VercelApiError } from "@/lib/vercelClient.server";
import { hasVercelMcpConnection } from "@/lib/vercelMcp.server";
import { SupabaseClient, SupabaseApiError } from "@/lib/supabaseClient.server";

export const runtime = "nodejs";

function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

async function checkGitHubConnection(userId: string) {
  const { data } = await getSupabaseAdmin()
    .from("github_connections")
    .select("github_username, selected_repo, installation_id, access_token")
    .eq("user_id", userId)
    .maybeSingle();

  if (!data) {
    return { connected: false, username: null as string | null, canWrite: false, selectedRepo: null as string | null, hasAppInstallation: false };
  }

  let canWrite = false;
  if (data.installation_id && isGitHubAppConfigured() && data.selected_repo) {
    try {
      const { token } = await createInstallationAccessToken(data.installation_id);
      const response = await fetch(`https://api.github.com/repos/${data.selected_repo}`, {
        headers: githubApiHeaders(token),
        cache: "no-store",
      });
      if (response.ok) {
        const repository = (await response.json()) as { permissions?: { push?: boolean } };
        canWrite = repository.permissions?.push === true;
      }
    } catch {
      canWrite = false;
    }
  }

  if (!canWrite && data.selected_repo) {
    const oauthToken = resolveGithubOAuthToken(data.access_token);
    if (oauthToken) {
      canWrite = (await checkGithubOAuthRepositoryWrite(oauthToken, data.selected_repo)).canWrite;
    }
  }

  return {
    connected: true,
    username: data.github_username ?? null,
    canWrite,
    selectedRepo: data.selected_repo ?? null,
    hasAppInstallation: Boolean(data.installation_id),
  };
}

export async function GET(req: NextRequest) {
  const requestedUserId = req.nextUrl.searchParams.get("userId");
  const verified = requestedUserId ? await requireVerifiedUser(req, requestedUserId) : null;
  if (verified?.response) return verified.response;
  const userId = verified?.user.id ?? null;

  const github = userId
    ? await checkGitHubConnection(userId)
    : { connected: false, username: null, canWrite: false, selectedRepo: null, hasAppInstallation: false };

  const vercel = userId
    ? await checkVercelConnection(userId, req.signal)
    : { connected: false, username: null, state: "disconnected" as const };

  const supabase = userId
    ? await checkSupabaseConnection(userId, req.signal)
    : { connected: false, username: null, state: "disconnected" as const };

  const wikipedia = userId
    ? { enabled: await getWikipediaEnabled(userId) }
    : { enabled: false };

  const mcp = userId ? await hasVercelMcpConnection(userId) : false;

  return Response.json({ github, vercel: { ...vercel, mcp }, supabase, wikipedia });
}

type IntegrationHealthState = "disconnected" | "connected" | "expired" | "permission_missing" | "provider_unavailable" | "no_projects";

function healthFromError(error: unknown): IntegrationHealthState {
  if (error instanceof IntegrationTokenError) {
    if (error.code === "not_connected") return "disconnected";
    if (error.code === "reauthorization_required") return "expired";
    if (error.code === "cancelled") throw error;
    return "provider_unavailable";
  }
  const status = error instanceof VercelApiError || error instanceof SupabaseApiError ? error.status : 0;
  if (status === 401) return "expired";
  if (status === 403) return "permission_missing";
  return "provider_unavailable";
}

async function checkVercelConnection(userId: string, signal?: AbortSignal) {
  let connection: Awaited<ReturnType<typeof getVercelConnection>> | null = null;
  try {
    connection = await getVercelConnection(userId, { signal });
    const inventory = await listAccessibleVercelProjects(connection.accessToken, userId, signal);
    if (inventory.projects.length === 0 && inventory.inaccessibleScopes > 0) return { connected: false, username: connection.username, state: "permission_missing" as const };
    return { connected: true, username: connection.username, state: inventory.projects.length === 0 ? "no_projects" as const : "connected" as const };
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    const state = healthFromError(error);
    return { connected: state === "provider_unavailable" && Boolean(connection), username: connection?.username ?? null, state };
  }
}

async function checkSupabaseConnection(userId: string, signal?: AbortSignal) {
  let connection: Awaited<ReturnType<typeof getSupabaseConnection>> | null = null;
  try {
    connection = await getSupabaseConnection(userId, { signal });
    const client = new SupabaseClient({ accessToken: connection.accessToken, userId, signal });
    const projects = await client.listProjects() as Array<{ id?: string; name?: string }>;
    return { connected: true, username: connection.username ?? (typeof projects[0]?.name === "string" ? projects[0].name : null), state: projects.length === 0 ? "no_projects" as const : "connected" as const };
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    const state = healthFromError(error);
    return { connected: state === "provider_unavailable" && Boolean(connection), username: connection?.username ?? null, state };
  }
}
