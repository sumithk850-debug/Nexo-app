# 14 — Durable Background Missions

**Status:** `Implemented` (Read-only tools only; command execution inside missions is `Planned`)

Reference companion: `docs/durable-mission-agent.md`, `docs/agent-sdk-runtime.md`.

## Supabase Tables (Migrations 015–023)

| Table | Role |
| --- | --- |
| `mission_jobs` | Canonical queue, status, lease ownership, and fencing tokens |
| `mission_tasks` | Ordered task graph nodes with acceptance criteria |
| `mission_checkpoints` | Idempotent saved state per completed step |
| `mission_events` | Append-only activity timeline rehydrated by `GET /api/missions/{id}` |
| `mission_tool_runs` | Per-step tool execution audit rows |
| `mission_steering` | User `steer` and `follow_up` directives surviving restarts |

## Key Runtime Modules

- `lib/missionRuntimeContract.ts` — canonical status, lease, and step contracts.
- `lib/missionTaskGraph.ts` — dependency ordering & ready-task resolution.
- `lib/missionVerification.ts` — evidence-based acceptance checking.
- `lib/missionWorkerAuth.ts` — HMAC authentication for `/api/internal/mission-worker`.
- `lib/agentSdk.server.ts` — bounded SDK step runner invoking `runGuardedNativeTool`.

## Quota & Safety Rules

1. **Read-only only:** Missions cannot run shell commands or mutate external accounts until a `mission_approvals` pause state is implemented and verified end-to-end.
2. **Quota pause:** Encountering upstream `429` transitions the job cleanly to `waiting_for_quota` — never failing destructively or upgrading to paid routes.
3. **Lease fencing:** Only the active lease owner may checkpoint or advance a task, preventing split-brain duplicate work.
4. **Polling timeline:** Mission Control rehydrates timeline state from Postgres via `GET /api/missions/{id}`.
