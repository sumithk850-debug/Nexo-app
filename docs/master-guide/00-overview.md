# 00 — System Overview & Core 8 Systems

**Status:** `Partially Implemented`

## Mission & Core Agreements

KYVORIX AI unifies all capabilities, operating rules, tools, autonomous agent workflows, authorization checks, and recovery guidance inside one controlled, token-efficient knowledge system.

Core design agreements:
- **Modular knowledge instead of monolithic prompt dumps** — load only the section or chunk needed for the current task.
- **Model-driven selection** — the model itself decides which guide chapter, anchor, or tool it needs; code never guesses intent with keyword lists.
- **Existing permissions & subscriptions stay authoritative** — documentation never grants access.
- **Hybrid $0/month architecture** — retain the existing Supabase Mission System and local Markdown storage instead of adding paid vector databases or duplicate durable stores.
- **Honest status labeling** — never present a `Planned` system as already `Implemented`.
- **Additive evolution** — integrate new systems without breaking existing working flows.

## The 8 Core Systems

| # | System | Status | Existing Foundation | Remaining Work |
| --- | --- | --- | --- | --- |
| 01 | Master Knowledge Documentation | `Implemented` | `SKILL.md`, `docs/master-guide/` (22 files), `docs/*.md` | Keep updated on every capability change |
| 02 | Intelligent Skill Loader | `Implemented` | `lib/capabilityGuide.server.ts`, `lib/masterGuide.ts`, `lib/masterGuide.server.ts`, `lib/skillManifest.ts` | Measure chunk-read patterns in production |
| 03 | Dynamic Permission Engine | `Partially Implemented` | `lib/intelligenceQuota.ts`, `lib/commandExecutionPolicy.ts`, `lib/toolDocumentation.ts`, `lib/chatRouting.ts` | Unify all 6 gates into one auditable policy trace |
| 04 | Agentic Error & Policy Interceptor | `Partially Implemented` | `lib/toolErrorClass.ts`, `lib/toolCallGuard.ts`, `lib/toolResultSanitizer.ts` | Full raw request/response inspection across every tool |
| 05 | Stateful Recovery Guard | `Partially Implemented` | `lib/checkpointStore.server.ts`, `lib/checkpointSupervisor.ts`, `lib/selfHealLoop.server.ts` | Persistent cross-restart Retry Guard & Recovery Decision Registry |
| 06 | Local Knowledge Retrieval | `Implemented` | In-memory cached `SKILL.md` + `docs/master-guide/*.md` with anchor & offset paging | Zero-cost lexical/heading retrieval; no paid vector DB |
| 07 | Self-Learning Engine | `Planned` | `lib/repoPlaybooks.server.ts`, `lib/agentTrace.ts` | Verified-fix knowledge store with explicit approval gate before modifying safety rules |
| 08 | Autonomous Verification Lab | `Partially Implemented` | 78 `scripts/verify-*` suites, `lib/missionVerification.ts`, isolated command runner | Automated fault-injection recovery suite & mobile device QA |

## Scope Transparency

Prior planning referenced a ~400-page master specification alongside a separate 29-section AI SDK 7.1 implementation blueprint. Rather than fabricating missing prose, this library documents the **actual verified repository architecture, exact modules, 30 tools, API routes, 8 core systems, 4-stage recovery engine, AI SDK 7.1 decisions, and 8-phase roadmap**.

## What KYVORIX Aims to Do Reliably

1. Know accurately what it can and cannot do.
2. Select the right tool from the safe catalog.
3. Load only the exact instructions, anchors, or chunks needed (paging with `offset` when large).
4. Verify subscription entitlements, user consent, scopes, and server policies before acting.
5. Execute tools safely with secret redaction and evidence verification.
6. Detect, classify, and safely recover from failures without duplicate side effects.
7. Pause, checkpoint, steer, and resume long-running multi-step work.
8. Report truthful progress and verified outcomes in the user's language (English or Sinhala).
