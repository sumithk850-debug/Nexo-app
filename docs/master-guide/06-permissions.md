# 06 — Dynamic Permission Engine & Consent

**Status:** `Partially Implemented` (All 6 gates enforced across dedicated modules; unified single policy-trace layer is planned)

## Golden Rule

> Documentation mentioning a capability, tool, or workflow **never** grants permission to execute it. Authorization is always computed server-side from verified state.

## The 6 Authorization Gates

| Gate | Purpose | Status | Current Enforcement |
| --- | --- | --- | --- |
| 1. Subscription Entitlement | Enforce Free / Pro / Ultra & Craft V5 access | `Implemented` | `lib/intelligenceQuota.ts`, `lib/chatRouting.ts`, `app/api/internal/entitlements/route.ts` |
| 2. User Consent | Confirm user explicitly requested external actions & enabled settings | `Implemented` | `Environment Access` toggle, Browser Extension toggle, integration connect cards |
| 3. Provider Scope | Verify OAuth/App installation grants requested resource access | `Implemented` | GitHub/Vercel/Supabase status & client wrappers, `403 permission_denied` classification |
| 4. Server Policy | Enforce hard safety boundaries (no private SSRF, safe SQL, bounded paths, no leaked secrets) | `Implemented` | `lib/commandExecutionPolicy.ts`, `lib/sqlGuard.ts`, `lib/toolDocumentation.ts` |
| 5. Action Approval | Pause mutating writes, custom shell commands, pushes, and production promotes for explicit confirmation | `Implemented` | `lib/commandApprovalStore.server.ts`, `github_write_proposals`, `app/api/supabase/action/route.ts`, `app/api/vercel/action/route.ts` |
| 6. Result Verification | Accept success only when required structured evidence is present | `Implemented` | `lib/toolCallGuard.ts`, `lib/missionVerification.ts` |

## Write vs. Read-Only Enforcement

- **Public read-only tools** (web fetch, Tavily, Wikipedia, public GitHub) require no account connection.
- **Connected read-only tools** require valid signed-in session + connected provider token + valid scope.
- **Ephemeral user-provided tokens** (GitHub/Vercel) permit **read-only only** for one task — never writes, deploys, Vercel logs, or Supabase access.
- **Mutating actions** (commits, repo creation, SQL writes, Vercel promotions, custom shell commands, git push, form submission in live browser) always require explicit user approval through the server-verified approval flow.

## Planned Unification

- Centralize policy evaluation decisions into one structured audit record per tool call (`gate`, `decision`, `reason_code`, `required_action`) without changing fail-closed behavior.
- Add `mission_approvals` pause/resume state before enabling any non-read-only tool inside durable background missions.
