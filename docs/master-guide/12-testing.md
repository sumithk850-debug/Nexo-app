# 12 — Testing System & Verification Lab

**Status:** `Partially Implemented` (78 verification scripts & Vercel build gates live; fault-injection recovery lab planned)

## Build-Time Verification Gate

Vercel production builds execute `npm run build`, which runs the full chained `test:*` suite **before** `next build`. A single failing regression test blocks deployment automatically.

## Verification Domains (78 `scripts/verify-*` Suites)

| Domain | Representative Scripts |
| --- | --- |
| Capabilities & Master Guide | `verify-skill-manifest.ts` (tools, runbooks, confidentiality, zero keyword routing, pagination, 22 docs) |
| Routing & Quotas | `verify-provider-model-routing.ts`, `verify-chat-routing.ts`, `verify-light-mode.ts`, `verify-token-accounting.ts` |
| Tool Execution & Guards | `verify-native-tools*`, `verify-native-tool-calling.ts`, `verify-native-tool-loop.ts`, `verify-tool-trust*`, `verify-tool-fallback*`, `verify-intent-router.ts` |
| Command Runner & Approvals | `verify-command-approval.ts`, `verify-command-runner-flow.ts`, `verify-runner-orchestrator.mjs`, `verify-command-callback.js`, `verify-screenshot-task.js` |
| GitHub, Supabase & Vercel | `verify-github-commit-flow.ts`, `verify-github-commit-fallback.ts`, `verify-github-access-unification.ts`, `verify-supabase-dispatcher.ts`, `verify-vercel-mcp-oauth.ts` |
| Security & Isolation | `verify-security-hardening.ts`, `verify-rls-hardening.ts`, `verify-ephemeral-tokens.ts` |
| Missions, Checkpoints & OS | `verify-durable-missions.ts`, `verify-checkpoint-resume.ts`, `verify-agentic-os.ts`, `verify-activity-timeline.ts`, `verify-issue2-task-handoff.ts` |
| UI & Extensions | `verify-browser-extension.mjs`, `verify-clarification-cards.ts`, `verify-speech-dictation.ts`, `verify-response-renderer*` |

## Autonomous Verification Lab (Planned Stage 4)

Target capabilities beyond current static/unit checks:
- Automated fault-injection drills (`401`, `403`, `429`, `5xx`, timeout, mid-turn disconnect) validating Recovery Decision Registry outputs.
- Cross-restart duplicate-execution tests proving Persistent Retry Guard blocks double writes.
- Automated mobile viewport & live reconnection QA matrix.
- Regression check ensuring self-learned fixes never weaken security or permission rules.
