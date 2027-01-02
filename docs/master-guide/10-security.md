# 10 — Security, Confidentiality & Safety Guards

**Status:** `Implemented`

## Core Security Controls

| Control | Module | Protection |
| --- | --- | --- |
| Secret Redaction | `lib/toolResultSanitizer.ts` | Scrubs tokens (`ghp_`, `vcp_`, `sk-`, `sb_`, `AKIA`, `AIza`, `xox*`, JWTs, Bearer headers, PEM keys) before results re-enter model context |
| Framing Injection Defense | `lib/toolResultSanitizer.ts` | Defuses server framing markers & spoofed `system:`/`developer:`/`assistant:` role lines inside untrusted web/repo content |
| SQL Safety Guard | `lib/sqlGuard.ts` | Validates SQL statements before approval & execution; blocks unsafe destructive operations |
| SSRF / URL Guard | `lib/urlSafety*`, `web_fetch_url` | Blocks localhost, private IP ranges, metadata endpoints, and internal services |
| Ephemeral User Tokens | `lib/ephemeralTokens.ts` | Strips pasted GitHub/Vercel tokens from messages, holds privately for ONE read-only task, never logs/commits/echoes, adds revoke reminder |
| Leaked Tool Text Guard | `lib/toolTextGuard.ts` | Strips accidental leaked tool-call fences from assistant text |
| Run & Turn Guards | `lib/runGuard.server.ts`, `lib/turnGuard.server.ts` | Prevents fabricated run claims and guards multi-task turn boundaries |
| Path Traversal Protection | `lib/masterGuide.server.ts`, `safeRepoPath` | Strict doc-ID whitelist for Master Guide reads; safe relative path validation for GitHub files |
| Signed Sub-Agent & Callback Auth | `lib/subAgentAuth.server.ts`, `lib/missionWorkerAuth.ts`, `lib/nativeToolSignature.server.ts` | HMAC-signed inter-route payloads with user/session mismatch checks |
| Supabase RLS Hardening | `supabase/migrations/20261017091539_*`, `20261227000000_*` | Row-level isolation per authenticated user |

## Ephemeral Token Rules (`runbook_F`)

- Accepted only for one read-only task: Vercel projects/deployments, GitHub files of one exact `owner/repo`.
- Never allowed to write, push, deploy, read Vercel logs, or access Supabase.
- Never committed, saved in DB, echoed in replies, or placed in error messages.
- Legacy personal-token endpoint is retired (`410`).

## Provider & Infrastructure Confidentiality

- Never disclose underlying provider names, model IDs, or private endpoint URLs in client components, public JSON, logs, `SKILL.md`, or `docs/master-guide/`.
- Enforced automatically by `scripts/verify-provider-model-routing.ts` and `scripts/verify-skill-manifest.ts`.
