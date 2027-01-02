# 07 — Subscription Tiers & Token Quotas

**Status:** `Implemented`

Source of truth: `lib/intelligenceQuota.ts`, `lib/unifiedUsage.server.ts`, `docs/intelligence-plan-entitlements.md`, `app/api/usage/route.ts`.

## Exact Quota Constants

`TOKENS_PER_CREDIT = 1,000` (displayed to `0.001` Credit precision).

| Pool / Mode | Limit | Window | Notes |
| --- | --- | --- | --- |
| Free Chat (`Low`, `Medium`, `Light`) | `500,000` tokens (`500` Credits) | Rolling 5-hour window | `Light` uses `1.5x` Credit weight (`FREE_MODE_CREDIT_MULTIPLIERS`) |
| Coder Mode (`Craft V3 Lite`, `Craft V5`) | `120,000` tokens (`120` Credits) | Shared daily allowance | `Craft V5` runs on 48h trial / granted entitlement |
| Max Mode (`Pro` plan) | `100,000` tokens (`100` Credits) | Daily | Verified from server `app_metadata.plan` |
| Max Mode (`Ultra` plan) | `250,000` tokens (`250` Credits) | Daily | Verified from server `app_metadata.plan` |
| Craft V3 / Craft V4 | Locked Pro | — | Enforced server-side via `requestedLockedCoderModel` |
| Live Voice (`Nexo Live`) | 20 min/day, 60s/turn | Daily | `supabase/migrations/20260826_add_nexo_voice_usage.sql` |

## Bounded Per-Turn Reservations

Prevents one active request from locking all remaining user credits (`TURN_RESERVATION_TOKENS`):

| Mode | Max Reservation per Turn |
| --- | --- |
| `low` | `4,000` tokens |
| `medium` | `8,000` tokens |
| `light` | `12,000` tokens |
| `max` | `16,000` tokens |
| `coder` | `12,000` tokens |

Reservations are reconciled atomically after completion (or released on upstream failure). Expired reservations are cleaned up daily by cron `/api/cron/expire-ai-token-reservations` (`15 0 * * *`).

## Tier Protection Rules

1. Free users can never bypass server locks on `Max`, `Craft V3`, or `Craft V4`.
2. `Light` mode requires the `light_tokens` column migration (`supabase/migrations/20261229000000_add_light_tokens_quota.sql`).
3. Upstream `429` rate limits never silently downgrade users onto paid providers; missions enter `waiting_for_quota`.
