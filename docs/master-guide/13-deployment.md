# 13 — Deployment & Production Operations

**Status:** `Implemented`

## Vercel Configuration

- Framework: Next.js App Router (`next.config.mjs`).
- Install command: `npm ci` (`vercel.json`).
- Function timeouts: `/api/chat` (`300s`), `/api/internal/sub-agent` (`300s`), `/api/internal/mission-worker` (`55s`).

## Serverless File Tracing (`outputFileTracingIncludes`)

Server routes that call `kyvorix_capability_guide` read Markdown files from disk at runtime using `fs.readFileSync`. Those files **must** stay included in `next.config.mjs`:

```js
outputFileTracingIncludes: {
  "/api/chat": ["./SKILL.md", "./docs/master-guide/**/*.md"],
  "/api/native-tools": ["./SKILL.md", "./docs/master-guide/**/*.md"],
  "/api/internal/sub-agent": ["./SKILL.md", "./docs/master-guide/**/*.md"],
}
```

If a new route invokes `kyvorix_capability_guide`, add it to `outputFileTracingIncludes` in the same commit or production builds will silently fall back to empty guide content.

## Scheduled Crons (`vercel.json`)

| Schedule (UTC) | Path | Purpose |
| --- | --- | --- |
| `0 2 * * *` | `/api/news/refresh` | Refresh verified Daily News edition |
| `15 0 * * *` | `/api/cron/expire-ai-token-reservations` | Release stale AI token reservations |
| `0 3 * * *` | `/api/cron/run-agent-watchers` | Evaluate configured repository watchers |

## Safe Rollout Checklist

1. Run relevant verification scripts (especially `npm run test:skill-manifest`).
2. Confirm zero secrets or forbidden internal names appear in `git diff` or client bundles.
3. Verify any new Supabase migration is documented and applied to production DB before relying on new columns (e.g., `20261229000000_add_light_tokens_quota.sql`).
4. Push to `main` and poll Vercel Production deployment until state is `READY`.
5. Keep all sensitive API keys stored only as encrypted Vercel Production environment variables.
