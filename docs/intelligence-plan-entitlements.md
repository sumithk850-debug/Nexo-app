# KYVORIX Intelligence Plan Entitlements

## Daily Max allowance

The initial server-enforced daily Max allowances are:

| Plan | Max tokens per UTC day |
|---|---:|
| Pro | 100,000 |
| Ultra | 250,000 |

Low and Medium continue sharing the existing 18,000-token daily Free allowance. Craft and Voice budgets remain separate.

## Trusted entitlement synchronization

Max access is derived only from Supabase Auth `app_metadata`, never browser-controlled `user_metadata`.

A verified billing system can synchronize a plan by sending a signed POST request to `/api/internal/entitlements` with:

```json
{
  "eventId": "billing-event-unique-id",
  "userId": "00000000-0000-4000-8000-000000000000",
  "plan": "pro"
}
```

Headers:
- `x-kyvorix-entitlement-timestamp`: current Unix timestamp in seconds.
- `x-kyvorix-entitlement-signature`: lowercase hex HMAC-SHA256 of `<timestamp>.<exact raw request body>`, keyed with the server-side `CRON_SECRET`.

Supported plans are `free`, `pro`, and `ultra`. Event IDs are idempotent. The handler updates trusted Auth `app_metadata.plan` and `app_metadata.subscription_tier`.

**Integration note:** The repository currently has no payment-provider webhook or subscription checkout integration. This endpoint is the secure entitlement receiver; a billing provider must call it after independently verifying a purchase, renewal, upgrade, or cancellation. Until then, no account is automatically granted a paid plan.
