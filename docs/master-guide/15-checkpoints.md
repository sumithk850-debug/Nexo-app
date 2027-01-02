# 15 — Long-Running Tasks, Checkpoints & Resume

**Status:** `Partially Implemented` (Checkpoints, continuation, steering live; full P1–P8 autonomous e-commerce/build orchestration across restarts evolving)

## Decomposition Example (P1–P8)

Complex requests (e.g., building a full web application) must be split into discrete, verifiable phases instead of attempted in one giant turn:

| Task | Phase | Verification Signal |
| --- | --- | --- |
| P1 | Requirements Analysis | Structured scope & constraints confirmed |
| P2 | Architecture Design | Module map & boundaries written |
| P3 | Database Design | Schema + RLS + migrations verified |
| P4 | UI Development | Responsive components rendered & typechecked |
| P5 | API Development | Validated routes + auth checks passing |
| P6 | Integration | End-to-end wiring verified |
| P7 | Testing | Automated verification suite passing |
| P8 | Security Review | Secret scan, authz, SQL/SSRF checks clean |

If P1–P4 finish and P5 hits a timeout or quota limit, **resume from P5** — never re-execute P1–P4.

## Existing Continuation & Checkpoint Modules

- `lib/checkpointStore.server.ts` & `lib/checkpointSupervisor.ts` — durable fallback checkpoints (`supabase/migrations/20261219062659_durable_checkpoint_fallbacks.sql`, cleanup `20261219063517_*`).
- `lib/taskContinuation.ts` — signed task continuation up to `TASK_MAX_SEGMENTS` (10 cycles) merging context, used tools, and action events.
- `lib/taskPlan.ts` — structured `kyvorix_task_plan` checklist tracking unfinished steps.
- `lib/nativeToolSignature.server.ts` — HMAC-signed context so only server-issued state for the same user & query can resume.

## Steering & New Instruction Queue

- While a mission or sub-agent run is active, users can submit `steer` (adjust current direction) or `follow_up` (queue next task) directives via `/api/missions/[id]` or `/api/sub-agents/steer`.
- Directives apply cleanly at step boundaries and survive serverless restarts.
- Starting a second standalone task after a first task finishes uses fresh turn-scoped context and idempotency keys so Mission Control transitions smoothly without sticking on `WORKING`.
