# 03 — Agent Orchestration & AI SDK 7.1 Blueprint

**Status:** `Partially Implemented` (Core loop, mission SDK worker, sub-agents live; full unified runtime & optional deferred discovery evolving)

## Current Runtime Decisions (`docs/agent-sdk-runtime.md`)

Pinned runtime: `ai 7.1.5`, `@ai-sdk/openai-compatible 3.0.105`, `zod 4.6.7`, Node >= 22.

| Area | Status | Actual Implementation |
| --- | --- | --- |
| Baseline & SDK Readiness | `Implemented` | Pinned install, lockfiles, `test:agent-sdk` |
| Shared Guarded Executor | `Implemented` | Both chat (`lib/nativeTools.server.ts`) and missions (`lib/agentSdk.server.ts`) invoke `runGuardedNativeTool` |
| Durable Mission Graph | `Implemented` | `mission_jobs`, `mission_tasks`, `mission_checkpoints`, `mission_events`, `mission_tool_runs`, `mission_steering` |
| Tool-Capable Worker | `Implemented` | Bounded rounds, sequential calls, read-only tools only, evidence verification |
| Live Timeline | `Implemented` | DB-rehydrated polling via `GET /api/missions/{id}` |
| Steering & Follow-Up Queue | `Implemented` | `steer` / `follow_up` applied at next step boundary, survives restarts |
| Deferred Tool Discovery | `Partially Implemented` | `toolSearch()` + `deferLoading` exists behind `KYVORIX_SDK_TOOL_SEARCH=1` (off by default; catalog already curated per request) |
| WorkflowAgent Pilot | `Deprecated` / Deferred | `@ai-sdk/workflow` rejected for now to avoid duplicate durable store & uncontrolled quota cost vs. $0 rule |
| Experimental Code Mode Sandbox | `Planned` (Off) | `@ai-sdk/code-mode` not installed; requires isolated QuickJS runtime |
| Mission Shell Execution | `Planned` (Not Enabled) | Missions remain read-only; shell commands run only via chat approval flow until `mission_approvals` pause state is built |

## Multi-Step Execution Controls

- **Task Planning:** `kyvorix_task_plan` tracks ordered checklists during complex turns (`lib/taskPlan.ts`).
- **Concurrency:** Read-only tools run with bounded concurrency (`defaultConcurrency: 3` via `mapWithConcurrency` in `lib/agentIntelligence.ts`); mutating/command tools run strictly sequentially (`defaultConcurrency: 1`).
- **Idempotency & Duplicate Protection:** Command runs use turn-scoped idempotency keys (`commandIdempotencyKey`) to prevent accidental duplicate execution across turns and retries.
- **Parallel Sub-Agents:** `lib/subAgentOrchestrator.server.ts` and `app/api/internal/sub-agent/route.ts` coordinate 2–5 parallel read-only workers with HMAC-signed tokens (`lib/subAgentAuth.server.ts`) and mid-flight steering (`app/api/sub-agents/steer/route.ts`).

## AI SDK 7.1 Blueprint Alignment

1. **ToolLoopAgent Pattern:** Bounded round/call budgets, tool-choice policy (`lib/toolChoicePolicy.ts`), and deadline reserves (`TOOL_LOOP_BUDGET_MS = 90s`, `MODEL_ROUND_RESERVE_MS = 30s`).
2. **Task Decomposition:** Break multi-stage requests into discrete verifiable slices (see `15-checkpoints.md` P1–P8).
3. **Budget-Aware Pausing:** Upstream `429` transitions missions to `waiting_for_quota` rather than failing or calling paid routes.
4. **Reconnection & Recovery:** Resume from saved checkpoints instead of redoing completed work.
5. **Evidence-First Completion:** Unverified steps cannot close a mission task.

## When to Keep vs. Upgrade

Keep the Supabase-backed hybrid design while all core workloads stay free-tier friendly. Revisit `WorkflowAgent` only on an isolated branch pilot after verifying zero-cost quotas and full parity (restart, cancel, quota pause, approval pause).
