# Agent runtime — AI SDK 7.1 decisions and Rev3 status

Pinned: `ai 7.1.5`, `@ai-sdk/openai-compatible 3.0.105`, `zod 4.6.7`, Node >= 22. Free OpenRouter models only; no AI Gateway, no paid fallback.

## What runs where
- **Chat** keeps its own streaming loop (`lib/nativeTools.server.ts`). Every tool call goes through `runGuardedNativeTool`.
- **Mission Worker** runs each step with the SDK (`lib/agentSdk.server.ts`): bounded rounds, sequential tool calls, read-only tools only, the same `runGuardedNativeTool` executor. The Action Engine, `toolCallGuard`, approvals and per-user isolation stay authoritative.
- **Durable state** is Supabase: `mission_jobs` (queue/lease), `mission_tasks` (task graph), `mission_checkpoints` (one per saved step, idempotent), `mission_events` (append-only timeline), `mission_tool_runs`, `mission_steering` (migrations 022, 023).

## Rev3 phase status
| Phase | Status |
| --- | --- |
| 0 Baseline / SDK readiness | Done: pinned install, lockfiles (npm + pnpm), Node 22 engine, `test:agent-sdk`. |
| 1 Shared agent core | Done: one guarded executor for chat and missions. |
| 2 Durable mission graph | Done: tasks, checkpoints, events, tool runs, lease fencing from migration 015. |
| 3 Tool-capable worker | Done: read-only tools, acceptance criteria, evidence-based verification. |
| 4 Live timeline | Done: timeline rehydrates from the database (`GET /api/missions/{id}`). Polling, not a push stream. |
| 5 Steering + queue | Done: `steer` / `follow_up`, applied at the next step boundary, survives restarts. |
| 6 Safe code execution | **Not enabled on purpose.** Missions have no shell. Commands only run through the existing approved runner from chat. Connecting it to missions needs a `mission_approvals` pause state and a live end-to-end test on GitHub Actions, which cannot be done from a sandbox. |
| 7 WorkflowAgent pilot | **Decision: retain Supabase.** See below. |
| 8 Hardening | Partly: secret-safe tracing (`lib/agentTrace.ts`), guest network quota, SQL guard, SSRF guard. Load/chaos tests and mobile device QA are not done. |

## WorkflowAgent decision
`WorkflowAgent` (`@ai-sdk/workflow`) needs `workflow@5`, the Vercel Workflow runtime. It would add a second durable store next to `mission_jobs`, and its quota/cost on the free plan is not under our control, which conflicts with the $0 rule and the "one canonical durable state" rule. Decision: keep the Supabase queue; revisit only if Vercel Workflow is verified free for this project and a branch pilot shows parity (restart, cancel, quota pause, approval pause).

## Tool discovery and Code Mode
- `toolSearch()` + `deferLoading` is implemented but off by default (`KYVORIX_SDK_TOOL_SEARCH=1`, only when more than 8 tools). The catalog is already narrowed per request by `selectRelevantTools`, so the gain is small and free models may handle deferred discovery worse. Measure before enabling.
- Code Mode (`@ai-sdk/code-mode`) is **not installed**: it needs an isolated QuickJS runtime and is experimental. Not worth the risk for the current read-only tools.

## Budget
All model calls use the free OpenRouter / Groq / Gemini free-tier routes already configured. A 429 pauses the mission (`waiting_for_quota`) instead of failing or switching to a paid model.
