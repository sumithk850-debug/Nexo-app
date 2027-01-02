# 09 — Error Handling & Autonomous Recovery Engine

**Status:** `Partially Implemented`

## 4-Stage Recovery Architecture

| Stage | Purpose | Status | Current Code / Planned Target |
| --- | --- | --- | --- |
| 1. Guidance Core | Supply tool requirements, error catalog, known fixes, and runbook links | `Partially Implemented` | `lib/toolDocumentation.ts`, `lib/toolErrorClass.ts`, `SKILL.md` Runbooks A–G, `docs/master-guide/` |
| 2. Execution Interceptor | Inspect arguments, execution lifecycle, responses, and policy violations | `Partially Implemented` | `lib/toolCallGuard.ts`, `lib/toolResultSanitizer.ts`, `lib/actionEngine.ts`; full raw req/res audit log is `Planned` |
| 3. Stateful Recovery Engine | Retry identity, idempotency, checkpoints, recovery decisions | `Partially Implemented` | `lib/checkpointStore.server.ts`, `lib/checkpointSupervisor.ts`, `lib/selfHealLoop.server.ts`; central Recovery Decision Registry & persistent cross-restart Retry Guard are `Planned` |
| 4. Autonomous Recovery Testing | Verify fix succeeded, confirm no regressions, validate side-effect safety | `Partially Implemented` | 78 `scripts/verify-*` tests, `lib/missionVerification.ts`; automated fault-injection recovery lab is `Planned` |

## Current Error Classification (`lib/toolErrorClass.ts`)

Provider errors are normalized into safe codes without leaking raw provider text:

| Code | Trigger | Model Guidance |
| --- | --- | --- |
| `reconnect_required` | HTTP `401` or expired/revoked token | Ask user to reconnect integration in Settings; nothing changed |
| `permission_denied` | HTTP `403` or missing scope | Explain missing permission plainly; reconnect with broader access |
| `rate_limited` | HTTP `429` | Ask user to retry shortly; missions pause as `waiting_for_quota` |
| `not_found` | HTTP `404` | Report project/table/resource missing or invisible to this connection |
| `timeout` | Timeout / abort | Confirm nothing changed; safe to retry idempotent reads |
| `provider_unavailable` | HTTP `5xx` | Report temporary error; safe to retry idempotent reads |

## Expected Error Recovery Flow

1. Detect failure & classify into error category.
2. Load matching runbook / guide section via `kyvorix_capability_guide` if needed.
3. Check whether permission or user reconnect is required (never retry around a `401`/`403`!).
4. Check idempotency: retry automatically **only** for `idempotent: true` read calls; mutating calls require idempotency key verification or explicit approval.
5. Execute safe recovery action or escalate cleanly with honest facts.
6. Re-verify tool evidence via `verifyToolResult`.
7. Report exact verified outcome (or unresolved blocker).

## Planned Recovery Extensions

- **Recovery Decision Registry:** structured table mapping `(tool_domain, error_code, idempotent)` to allowed actions (`retry_backoff`, `load_runbook`, `ask_reconnect`, `ask_approval`, `pause_quota`, `escalate`).
- **Persistent Retry Guard:** DB-backed retry counter keyed by `(run_id, step_id, idempotency_key)` surviving serverless cold starts so duplicate side effects are impossible.
- **Bounded Request/Response Audit:** redacted structured snapshots of tool inputs/outputs for diagnostics without storing secrets.
