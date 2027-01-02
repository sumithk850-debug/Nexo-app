# 16 — Persistence, Storage & Self-Learning Design

**Status:** `Partially Implemented` (Supabase persistence & RLS live; Self-Learning Engine is `Planned`)

## Primary Persistence Layers

| Layer | Technology | Examples |
| --- | --- | --- |
| Relational State | Supabase Postgres + RLS | Chats, messages, integration connections, proposals, missions, playbooks, watchers, quotas |
| Vector Search (Optional) | `pgvector` (`20260807_add_pgvector.sql`) | Memory embeddings with hardened RLS (`20261227000000_harden_memory_embeddings_rls.sql`) |
| Object Storage | Supabase Storage | Bounded command runner screenshots (owner-only serving), generated artifacts |
| Ephemeral Server Cache | In-memory (`server-only`) | `SKILL.md` (`lib/skillManifest.server.ts`), `docs/master-guide/*.md` (`lib/masterGuide.server.ts`) |
| Client Drafts | Browser local storage | UI drafts & preferences only (never secrets or tokens) |

## Key Migration Groups

- **Integrations & Auth:** `migrations/003_integration_connections.sql` – `009_github_app_installations.sql`, `025_github_mcp_write_approvals.sql`, `032_vercel_mcp_connections.sql`.
- **Autonomy & Runner:** `015_durable_mission_jobs.sql` – `024_agentic_os_playbooks_watchers_loops.sql`, `024_command_job_images.sql`, `027_browser_sessions.sql`, `030_browser_control.sql`, `031_browser_saved_sessions.sql`.
- **Quotas & Usage:** `20261212152551_kyvorix_unified_ai_usage_ledger.sql` – `20261229000000_add_light_tokens_quota.sql`.
- **Checkpoints & Hardening:** `20261017091539_harden_public_rls_chat_usage.sql`, `20261219062659_durable_checkpoint_fallbacks.sql`, `20261227000000_harden_memory_embeddings_rls.sql`.

## Self-Learning Engine (`Planned` — Core System 07)

Design principles for future verified-fix learning:
1. Store only **sanitized, verified** `(error_signature, domain, fix_pattern, verification_evidence)` records — never raw tokens, user private code, or unverified guesses.
2. Promote learned patterns into runbooks or `repoPlaybooks` **only after** automated verification passes.
3. **Hard safety lock:** the Self-Learning Engine may **never** modify permission gates, subscription entitlements, secret redaction, SQL guards, or approval requirements without explicit human code review & approval.
4. Zero paid vector dependency required: match verified entries by structured domain/error code + heading metadata.
