# 11 — Integrations & MCP Ecosystem

**Status:** `Implemented`

## Integration Matrix

| Integration | Auth Mode | Read Capabilities | Write Capabilities (Approval-Gated) | Status |
| --- | --- | --- | --- | --- |
| GitHub | Public API / OAuth / GitHub App / Encrypted single-repo token (<=30d) | Public search/README, repo files, batch read (up to 25 files), MCP tools, dev intelligence | Commits (up to 50 files), create repo, runner git push | `Implemented` |
| Vercel | OAuth + optional Vercel MCP OAuth | List projects, deployments, deployment details, build logs, domains, env **names** (never values) | Production promotion (approval-gated) | `Implemented` |
| Supabase | OAuth | List projects, tables, describe columns, redacted sample rows, RLS policies, advisors, edge functions | Validated SQL execution (approval-gated via `sqlGuard`) | `Implemented` |
| Tavily Web Research | Server API key | Deep web search + page extraction, verified web image search | None (read-only) | `Implemented` |
| Wikipedia | User toggle in Integrations | Encyclopedia search | None (read-only) | `Implemented` |
| Live Browser Automation | Environment Access + GitHub connected | Opens real public websites, reads, navigates, captures steps | Form submit / state changes pause for explicit approval | `Implemented` |
| Browser Extension DOM Fix | Optional toggle (default ON) & pairing (`/browser-automation`) | Reads user's own paired tab | Guided DOM-to-code fix proposal | `Implemented` |

## Deprecated / Retired

- **Legacy GitHub personal-token route:** retired (`410`). Replaced by GitHub OAuth / App installation and the short-lived (`<= 30` day) encrypted single-repository token panel.
- **Legacy AI image generation:** retired; replaced by verified web image search (`tavily_search_images`).

## Missing Connection Behavior

When a user asks to inspect a disconnected integration (e.g., GitHub, Vercel, Supabase), check `live_status` via `kyvorix_capability_guide` and surface the matching inline **Integration Connect Card** so the user can connect without dead ends. Never fabricate results from an unconnected service.

## Dynamic MCP Allowlisting

- `github_mcp_*`: validated by `isMcpWriteToolName` (writes always `approval_required`, `concurrencyGroup: "command"`, `idempotent: false`).
- Remote MCP tools (Supabase/Vercel): validated by `remoteMcpToolName`, read-only, bounded timeout `25s`, result checked for `truncated` flag.
