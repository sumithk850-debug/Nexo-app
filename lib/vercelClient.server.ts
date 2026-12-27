import { withTimeout } from "@/lib/fetchTimeout";
import "server-only";
import { getVercelConnection as resolveVercelConnection } from "@/lib/integrationTokenLifecycle.server";

export const runtime = "nodejs";

export interface VercelConnection {
  userId: string;
  username: string | null;
  accessToken: string;
}

export async function getVercelConnection(userId: string, options?: { forceRefresh?: boolean; signal?: AbortSignal }): Promise<VercelConnection | null> {
  try {
    return await resolveVercelConnection(userId, options);
  } catch (error) {
    if (options?.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    return null;
  }
}

export interface VercelApiOptions {
  /** Omit for a personal Vercel account; provide for a resolved team scope. */
  teamId?: string | null;
  accessToken: string;
  userId?: string;
  signal?: AbortSignal;
}

export interface VercelScope {
  kind: "personal" | "team";
  teamId: string | null;
  label: string;
}

export interface VercelProject {
  id: string;
  name: string;
  framework: string | null;
  productionUrl: string | null;
}

export interface ScopedVercelProject extends VercelProject {
  scope: VercelScope;
}

export interface AccessibleVercelProjects {
  projects: ScopedVercelProject[];
  checkedScopes: number;
  inaccessibleScopes: number;
}

/**
 * Thin wrapper around Vercel's REST API. It uses only the authenticated
 * user's OAuth token. Read operations are the default; promotion remains a
 * separate approval-gated action at its route boundary.
 */
export class VercelClient {
  constructor(private options: VercelApiOptions) {}

  private async request(path: string, init?: RequestInit) {
    const url = new URL(`https://api.vercel.com${path}`);
    if (this.options.teamId) url.searchParams.set("teamId", this.options.teamId);
    const requestOnce = (accessToken: string) => fetch(url.toString(), {
      ...init,
      headers: { Authorization: `Bearer ${accessToken}`, ...(init?.headers ?? {}) },
      // Every provider call is bounded: the caller's cancel signal plus a 25 s ceiling.
      signal: withTimeout(init?.signal ?? this.options.signal, 25_000),
      cache: "no-store",
    });
    let res = await requestOnce(this.options.accessToken);
    if (res.status === 401 && this.options.userId) {
      const renewed = await getVercelConnection(this.options.userId, { forceRefresh: true, signal: this.options.signal });
      if (renewed?.accessToken && renewed.accessToken !== this.options.accessToken) {
        this.options.accessToken = renewed.accessToken;
        res = await requestOnce(renewed.accessToken);
      }
    }
    if (!res.ok) {
      const status = res.status;
      await res.body?.cancel().catch(() => undefined);
      throw new VercelApiError(status, `Request failed with HTTP ${status}`);
    }
    return res.json() as Promise<Record<string, unknown>>;
  }

  /** Lists the first 100 teams available to the connected account. */
  async listTeams(): Promise<VercelScope[]> {
    const data = await this.request("/v2/teams?limit=100");
    const teams = Array.isArray(data.teams) ? data.teams : [];
    return teams.flatMap((team) => {
      if (!team || typeof team !== "object" || Array.isArray(team)) return [];
      const item = team as Record<string, unknown>;
      if (typeof item.id !== "string") return [];
      const label = typeof item.name === "string" && item.name.trim() ? item.name : "Vercel team";
      return [{ kind: "team" as const, teamId: item.id, label }];
    });
  }

  /** Lists projects visible in this exact account or team scope. */
  async listProjects(): Promise<VercelProject[]> {
    const data = await this.request("/v10/projects?limit=100");
    const projects = Array.isArray(data.projects) ? data.projects : [];
    return projects.flatMap((project) => {
      if (!project || typeof project !== "object" || Array.isArray(project)) return [];
      const item = project as Record<string, unknown>;
      if (typeof item.id !== "string" || typeof item.name !== "string") return [];
      return [{
        id: item.id,
        name: item.name,
        framework: typeof item.framework === "string" ? item.framework : null,
        productionUrl: typeof item.productionUrl === "string" ? item.productionUrl : null,
      }];
    });
  }

  /** Lists recent deployments for a project in this exact account or team scope. */
  async listDeployments(projectId: string) {
    const data = await this.request(`/v6/deployments?projectId=${encodeURIComponent(projectId)}&limit=25`);
    const deployments = Array.isArray(data.deployments) ? data.deployments : [];
    return deployments.flatMap((deployment) => {
      if (!deployment || typeof deployment !== "object" || Array.isArray(deployment)) return [];
      const item = deployment as Record<string, unknown>;
      if (typeof item.id !== "string") return [];
      const meta = item.meta && typeof item.meta === "object" && !Array.isArray(item.meta)
        ? item.meta as Record<string, unknown>
        : null;
      return [{
        id: item.id,
        url: typeof item.url === "string" ? item.url : null,
        readyState: typeof item.readyState === "string" ? item.readyState : null,
        createdAt: typeof item.createdAt === "number" ? item.createdAt : null,
        meta: meta ? { gitCommitMessage: typeof meta.gitCommitMessage === "string" ? meta.gitCommitMessage : null } : null,
        isProduction: Array.isArray(item.targets) && item.targets.includes("production"),
        projectId: typeof item.projectId === "string" ? item.projectId : null,
        ready: item.ready === true,
      }];
    });
  }

  /** Build events (build log lines) for a deployment. */
  async buildEvents(deploymentId: string) {
    const data = await this.request(`/v2/deployments/${encodeURIComponent(deploymentId)}/events`);
    const builds = Array.isArray(data.builds) ? data.builds : [];
    const lambdas = Array.isArray(data.lambdas) ? data.lambdas : [];
    return {
      build: builds.flatMap((build) => {
        if (!build || typeof build !== "object" || Array.isArray(build)) return [];
        const logs = (build as Record<string, unknown>).logs;
        return Array.isArray(logs) ? logs : [];
      }),
      lambdas: lambdas.flatMap((lambda) => {
        if (!lambda || typeof lambda !== "object" || Array.isArray(lambda)) return [];
        const logs = (lambda as Record<string, unknown>).logs;
        return Array.isArray(logs) ? logs : [];
      }),
    };
  }

  async getDeployment(deploymentId: string) {
    return this.request(`/v13/deployments/${encodeURIComponent(deploymentId)}`);
  }

  /** The last build log lines of a deployment, oldest first. */
  async deploymentLogLines(deploymentId: string): Promise<string[]> {
    const data: unknown = await this.request(`/v3/deployments/${encodeURIComponent(deploymentId)}/events?direction=backward&limit=200`);
    if (!Array.isArray(data)) return [];
    return data.flatMap((event) => {
      const item = (event ?? {}) as { text?: unknown; created?: unknown; payload?: { text?: unknown } };
      const line = typeof item.text === "string" ? item.text : typeof item.payload?.text === "string" ? item.payload.text : "";
      return line.trim() ? [{ line: line.slice(0, 400), at: typeof item.created === "number" ? item.created : 0 }] : [];
    }).sort((a, b) => a.at - b.at).map((entry) => entry.line);
  }

  async listDomains(projectId: string) {
    const data = await this.request(`/v9/projects/${encodeURIComponent(projectId)}/domains?limit=50`);
    return (Array.isArray(data.domains) ? data.domains : []).flatMap((domain) => {
      const item = (domain ?? {}) as Record<string, unknown>;
      return typeof item.name === "string" ? [{ name: item.name, verified: item.verified === true, redirect: typeof item.redirect === "string" ? item.redirect : null }] : [];
    });
  }

  /** Environment variable names and targets only; values are never copied out of the response. */
  async listEnvNames(projectId: string) {
    const data = await this.request(`/v10/projects/${encodeURIComponent(projectId)}/env`);
    return (Array.isArray(data.envs) ? data.envs : []).flatMap((env) => {
      const item = (env ?? {}) as Record<string, unknown>;
      if (typeof item.key !== "string") return [];
      const targets = (Array.isArray(item.target) ? item.target : [item.target]).filter((value): value is string => typeof value === "string");
      return [{ key: item.key, targets, type: typeof item.type === "string" ? item.type : null }];
    });
  }

  /** Promote a deployment to production (write — must be approval-gated). */
  async promoteDeployment(deploymentId: string) {
    return this.request(`/v13/deployments/${encodeURIComponent(deploymentId)}/promote`, {
      method: "POST",
    });
  }
}

/**
 * Reads project inventories across the personal account plus every team that
 * the authenticated account exposes. A forbidden scope is recorded rather
 * than treated as an empty account, and its raw provider response is never
 * sent to the browser.
 */
export async function listAccessibleVercelProjects(accessToken: string, userId?: string, signal?: AbortSignal): Promise<AccessibleVercelProjects> {
  const personalScope: VercelScope = { kind: "personal", teamId: null, label: "Personal account" };
  const personalClient = new VercelClient({ accessToken, userId, signal });

  let teamScopes: VercelScope[] = [];
  try {
    teamScopes = await personalClient.listTeams();
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    // Listing teams is optional for a valid personal account; the per-scope
    // reads below still establish whether any accessible projects exist.
  }

  const scopes = [personalScope, ...teamScopes];
  const settled = await Promise.all(
    scopes.map(async (scope) => {
      try {
        const projects = await new VercelClient({ accessToken, teamId: scope.teamId, userId, signal }).listProjects();
        return { scope, projects, accessible: true };
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
        return { scope, projects: [] as VercelProject[], accessible: false };
      }
    })
  );

  const projects = settled.flatMap(({ scope, projects }) => projects.map((project) => ({ ...project, scope })));
  return {
    projects,
    checkedScopes: settled.length,
    inaccessibleScopes: settled.filter((result) => !result.accessible).length,
  };
}

export class VercelApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(`Vercel API error ${status}: ${message}`);
    this.status = status;
  }
}
