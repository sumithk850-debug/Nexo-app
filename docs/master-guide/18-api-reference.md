# 18 — API Route Reference

**Status:** `Reference`

All routes under `app/api/` enforce server-side authentication (`requireVerifiedUser` or route-specific HMAC/cron secrets) unless explicitly public.

## Chat, Tools & Knowledge
- `POST /api/chat` — primary SSE streaming chat + tool loop (`maxDuration: 300s`).
- `POST /api/chat/turn` — turn lifecycle helpers.
- `GET/POST /api/chats`, `GET/POST /api/chats/[id]/messages` — chat persistence.
- `POST /api/native-tools` — SSE native tool preparation with signed context (`maxDuration: 120s`).
- `POST /api/intent` — model-driven intent routing helper.
- `GET /api/usage` — current user quota & Credit snapshot.

## Autonomy, Missions & Workers
- `GET/POST /api/missions`, `GET/PATCH/DELETE /api/missions/[id]` — durable mission control & timeline rehydration.
- `POST /api/internal/mission-worker` — HMAC-authenticated mission worker step (`maxDuration: 55s`).
- `POST /api/internal/sub-agent` — HMAC-authenticated parallel sub-agent worker (`maxDuration: 300s`).
- `POST /api/sub-agents/steer` — live steering/skip directives.
- `GET/POST /api/playbooks`, `GET/POST /api/watchers`, `POST /api/self-heal` — Agentic OS controls.

## Command Runner & Browser Automation
- `POST /api/command-execution`, `/install`, `/report`, `/callback` (HMAC), `/images` (owner-only screenshots).
- `POST /api/settings/environment-access` — Environment Access toggle.
- `POST /api/browser-agent`, `/step`, `/stream`, `/export`, `/saved-session` — live public browser automation.
- `POST /api/browser/connection`, `/dom-fix`, `/extension-toggle` — browser extension pairing & toggle.

## Integrations
- **GitHub:** `/login`, `/callback`, `/app-install`, `/app-callback`, `/status`, `/repos`, `/file`, `/proposals`, `/commit`, `/create-repo`, `/repo-token`, `/memory`, `/api/webhooks/github`, `/personal-token` (legacy retired `410`).
- **Vercel:** `/login`, `/callback`, `/status`, `/deployments`, `/tool`, `/action`, `/mcp/login`, `/mcp/callback`, `/mcp/client`.
- **Supabase:** `/login`, `/callback`, `/status`, `/projects`, `/schema`, `/tool`, `/action`.
- **Research & Media:** `/api/web-research`, `/api/wikipedia/search`, `/api/integrations/wikipedia`, `/api/youtube/search`, `/api/news`, `/api/news/refresh` (cron).

## Artifacts, Voice, Studio & Platform
- `POST /api/artifacts/excel`, `POST /api/artifacts/presentation`.
- `POST /api/nexo/voice`, `/session`, `/usage`.
- `GET/POST /api/studio/projects`, `POST /api/craft-v5/trial`, `GET /api/integrations/status`.
- `POST /api/development-intelligence`, `/repository-analysis`.
- `POST /api/feedback`, `/api/profile/avatar`, `/api/push/subscribe`.
- **Internal/Cron:** `/api/internal/entitlements`, `/api/cron/expire-ai-token-reservations`, `/api/cron/run-agent-watchers`.
