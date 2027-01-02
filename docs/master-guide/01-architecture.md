# 01 — System Architecture

**Status:** `Implemented`

## High-Level Runtime Topology

KYVORIX AI runs as a **Next.js App Router** application deployed to **Vercel** (Node.js runtime) with **Supabase** (Auth, Postgres, RLS, Storage, durable mission tables) and an **isolated GitHub Actions Command Runner** for repository builds, tests, screenshots, and live browser tasks.

| Layer | Responsibility | Key Files |
| --- | --- | --- |
| UI Shell | Chat, Mission Control, Studio, Integrations, Settings, Browser Automation | `app/page.tsx`, `components/*` |
| API Routes | Authenticated SSE chat, native-tools preparation, internal workers, OAuth callbacks, webhooks | `app/api/**/route.ts` |
| Model & Routing | Mode resolution, server-only engine selection, silent fallback chains | `lib/providers.server.ts`, `lib/chatRouting.ts`, `lib/tokenAccounting.ts` |
| Tool & Skill Layer | Catalog allowlist, guarded executor, progressive documentation loader | `lib/toolCatalog.ts`, `lib/nativeTools.server.ts`, `lib/capabilityGuide.server.ts`, `lib/masterGuide.ts` |
| Autonomy Layer | Sub-agents, durable missions, task graphs, checkpoints, playbooks, watchers, self-heal | `lib/subAgentOrchestrator.server.ts`, `lib/agentSdk.server.ts`, `lib/checkpointStore.server.ts` |
| Execution Runner | Isolated ephemeral workflow jobs with callback HMAC verification | `lib/commandExecutionPolicy.ts`, `app/api/command-execution/**` |
| Persistence | Supabase Postgres with RLS, Storage buckets, atomic quota RPCs | `migrations/*.sql`, `supabase/migrations/*.sql` |

## Hybrid Architecture Decision

- **Retain Supabase Mission Queue:** Do not introduce a second durable state engine alongside `mission_jobs`.
- **Chat Streaming Loop:** Chat uses `lib/nativeTools.server.ts` for low-latency streaming and guarded tool rounds.
- **Mission Worker Steps:** Background mission steps run through `lib/agentSdk.server.ts` using the **same** `runGuardedNativeTool` executor, Action Engine, and verification guard.
- **Single Source of Truth:** All knowledge files live directly inside the repo (`SKILL.md` and `docs/master-guide/*.md`) and are bundled into serverless routes via `outputFileTracingIncludes` in `next.config.mjs`.

## Serverless Time & Tracing Boundaries

| Route | `maxDuration` | Bundled Knowledge |
| --- | --- | --- |
| `app/api/chat/route.ts` | `300s` | `SKILL.md`, `docs/master-guide/**/*.md` |
| `app/api/native-tools/route.ts` | `120s` | `SKILL.md`, `docs/master-guide/**/*.md` |
| `app/api/internal/sub-agent/route.ts` | `300s` | `SKILL.md`, `docs/master-guide/**/*.md` |
| `app/api/internal/mission-worker/route.ts` | `55s` | Mission worker contract (read-only tools) |

## Architectural Invariants

1. **Zero secrets in client bundles** — all API keys, signing secrets, and provider endpoints stay in `*.server.ts` modules.
2. **Fail-closed tool allowlist** — only tools present in `TOOL_CATALOG` (plus validated MCP patterns) may be offered.
3. **Evidence before claims** — the assistant must never report a read, write, search, build, or deploy succeeded unless verified tool output confirms it.
4. **Zero keyword intent routing** — code never guesses user intent using regex word lists; the model decides which tool and guide section to call.
