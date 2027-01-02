# 05 — Skills & Intelligent Skill Loader

**Status:** `Implemented`

## Two-Tier Knowledge Architecture

| Layer | Location | Loading Mode | Purpose |
| --- | --- | --- | --- |
| Always-on Compact Summary | `COMPACT_SKILL_SUMMARY` in `lib/skillManifest.ts` | Injected every turn (`< 4,000` chars) | Minimal orientation + pointer to `kyvorix_capability_guide` |
| Operational Manifest & Runbooks | `SKILL.md` (380 lines, Runbooks A–G) | On-demand via `kyvorix_capability_guide` | Complete capabilities, boundaries, step-by-step runbooks |
| Modular Master Library | `docs/master-guide/*.md` (22 chapters) | On-demand via `master_index`, `master_doc`, `headings_only`, `anchor`, `offset` | Deep architecture, policies, recovery, API maps, scenarios |
| Live User Status | `lib/liveCapabilityStatus.server.ts`, `lib/commandCapability.server.ts` | On-demand (`live_status`, `command_runner_status`) | Real-time connected accounts & runner readiness |
| Per-Tool Documentation | `lib/toolDocumentation.ts` | Attached dynamically for offered tools | Purpose, workflow, safety, and evidence rules per tool |

## Progressive Disclosure & Pagination Contract

To eliminate wasted tokens while still allowing full reading of deep chapters:

1. **Discover:** call `kyvorix_capability_guide` with `{ sections: ["master_index"] }`.
2. **Outline (optional):** call `{ master_doc: "09-error-recovery", headings_only: true }` to fetch only heading slugs (~300–800 chars).
3. **Target Read:** call `{ master_doc: "09-error-recovery", anchor: "4-stage-recovery-architecture" }`.
4. **Paged Multi-Call Read:** default chunk size is `5,500` chars (capped between `1,000` and `7,000` chars, automatically clamped below the model's `maxResultChars`). If `has_more` is `true`, call again with `offset: next_offset` until `has_more` is `false`.

All splits happen on paragraph/newline boundaries (and never split UTF-16 surrogate pairs), so multi-call reads stitch together cleanly in both English and Sinhala.

## Active Operating Runbooks (`SKILL.md` Section 20)

| Key | Runbook |
| --- | --- |
| `runbook_A` | Debugging Production / Vercel Deployment Failures |
| `runbook_B` | Safe Repository Code Investigation & Editing (GitHub) |
| `runbook_C` | Supabase Schema Inspection & Safe SQL Changes |
| `runbook_D` | Running Builds, Tests, Audits & Visual Verification (Command Runner) |
| `runbook_E` | Deep Web Research & Fact Verification |
| `runbook_F` | User-Provided Token Handling (GitHub / Vercel) |
| `runbook_G` | Artifacts (Excel / PowerPoint), Live Voice & Browser DOM Fix |

## Zero-Keyword-Routing Invariant

`scripts/verify-skill-manifest.ts` explicitly forbids keyword/regex routing helpers (`QUERY_PATTERN`, `RUNBOOK_MATCHERS`, `matchRunbookKeys`, `isCapabilityOrSkillQuery`, `shouldIncludeLiveCapabilityStatus`) across `lib/skillManifest.ts`, `lib/skillManifest.server.ts`, `lib/liveCapabilityStatus.server.ts`, `lib/commandCapability.server.ts`, `lib/capabilityGuide.server.ts`, and `lib/masterGuide.ts`. The **model alone** decides what to load.
