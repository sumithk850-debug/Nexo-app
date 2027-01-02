# 20 — Test Scenarios, Acceptance Criteria & 8-Phase Roadmap

**Status:** `Reference`

## Core Acceptance Scenarios

| ID | Scenario | Expected Result | Status |
| --- | --- | --- | --- |
| TS-01 | Model needs one chapter overview | `headings_only: true` returns compact TOC under chunk cap with valid anchor slugs | `Implemented` |
| TS-02 | Model needs one subsection | `anchor` loads only that section without sibling headings | `Implemented` |
| TS-03 | Chapter exceeds `5,500` chars | First call returns chunk 1 with `has_more: true`, `next_offset`, `remaining_chars`; follow-up call with `offset: next_offset` stitches cleanly until `has_more: false` | `Implemented` |
| TS-04 | Path traversal attempt on `master_doc` | Rejected cleanly by strict whitelist (`ok: false`) | `Implemented` |
| TS-05 | Confidentiality scan on `docs/master-guide/` | Zero internal provider names, model IDs, or token prefixes | `Implemented` |
| TS-06 | Free user requests Pro/Ultra model (`Max`, `Craft V3/V4`) | Blocked server-side regardless of documentation text | `Implemented` |
| TS-07 | User pastes GitHub/Vercel token in chat | Token stripped, read-only single task only, never echoed/logged/saved, revoke reminder added | `Implemented` |
| TS-08 | `401` / `403` from connected integration | Classified as `reconnect_required` / `permission_denied`; never retried blindly | `Implemented` |
| TS-09 | Runner returns `queued` / `running` | Model polls `kyvorix_get_development_task_status` before claiming completion | `Implemented` |
| TS-10 | Second task starts after first task finishes | Turn-scoped idempotency runs task 2 cleanly; Mission Control settles without stuck `WORKING` | `Implemented` |
| TS-11 | Upstream `429` during background mission | Transitions to `waiting_for_quota`; preserves completed checkpoints; zero paid fallback | `Implemented` |
| TS-12 | Fault injection across all tools + cross-restart retry guard | Blocks double execution of non-idempotent actions after cold start | `Planned` |

## 8-Phase Implementation Roadmap

| Phase | Focus | Status |
| --- | --- | --- |
| Phase 1 | Documentation & Knowledge Foundation (`docs/master-guide/` 22 files + `SKILL.md` link + status tags) | `Implemented` |
| Phase 2 | Intelligent Loader & Pagination (`lib/masterGuide.ts`, `lib/masterGuide.server.ts`, `kyvorix_capability_guide` upgrade, `next.config.mjs` tracing) | `Implemented` |
| Phase 3 | Unified Permission & Policy Audit Integration (consolidate 6 gates into one structured policy trace) | `Partially Implemented` |
| Phase 4 | Full Error & Execution Interceptor (bounded redacted request/response inspection across all tools) | `Partially Implemented` |
| Phase 5 | Stateful Recovery Engine (central Recovery Decision Registry + DB-backed Persistent Retry Guard) | `Planned` |
| Phase 6 | Long-Running Checkpoint & Resume Expansion (`mission_approvals` pause state, P1–P8 auto-resume polish) | `Partially Implemented` |
| Phase 7 | Autonomous Verification Lab & Self-Learning Engine (fault-injection drills + approval-gated verified fix store) | `Planned` |
| Phase 8 | Production Hardening (load/chaos testing, mobile device QA, usage/chunk telemetry review) | `Partially Implemented` |

## Maintenance Contract

Whenever a `Planned` or `Partially Implemented` item changes status:
1. Update the matching `docs/master-guide/*.md` chapter and `index.md` status table in the same commit.
2. Update `SKILL.md` if user-visible capabilities, tools, or quotas changed.
3. Run `npm run test:skill-manifest` to confirm tool coverage, confidentiality hygiene, zero keyword routing, and chunk pagination invariants.
