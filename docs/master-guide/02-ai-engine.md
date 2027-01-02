# 02 — AI Engine & Model Modes

**Status:** `Implemented`

## Public Modes & Capabilities

All user-facing mode names are branded exclusively as KYVORIX profiles. Underlying provider names, endpoint URLs, model families, and weights are strictly confidential and must never appear in UI copy, API responses, error messages, logs, or documentation.

| Public Profile | Internal ID | Tier | `maxRounds` | `maxCalls` | `maxDocumentationChars` | `maxResultChars` |
| --- | --- | --- | --- | --- | --- | --- |
| Low | `nexio-1.1` | Free | 4 | 8 | 24,000 | 14,000 |
| Medium | `spadec-3.5` (legacy `galex-4.0`) | Free | 4 | 8 | 24,000 | 14,000 |
| Light | `velox-2.0` | Free (1.5x Credit weight) | 4 | 8 | 24,000 | 14,000 |
| Max | `brainex-10.8` | Pro / Ultra | 4 | 8 | 24,000 | 14,000 |
| Craft V3 Lite | `craft-v3-lite` | Coder Mode (Free allowance) | 3 | 6 | 16,000 | 9,000 |
| Craft V5 | `craft-v5` | Coder Mode (48h trial / grant) | 4 | 8 | 24,000 | 12,000 |
| Craft V3 | `craft-v3` | Coder Mode (Locked Pro) | 3 | 6 | 18,000 | 10,000 |
| Craft V4 | `craft-v4` | Coder Mode (Locked Pro) | 4 | 8 | 22,000 | 12,000 |
| Unknown fallback | `*` | Conservative | 2 | 4 | 12,000 | 8,000 |

Source of truth: `lib/modelToolCapabilities.ts`, `lib/coderModels.ts`, `lib/models.ts`.

## Coder Mode Architecture

- All four Code Mode profiles (`craft-v3-lite`, `craft-v5`, `craft-v3`, `craft-v4`) route server-side through the private `"coder_engine"` configuration in `lib/providers.server.ts`, backed by encrypted env var `CODER_ENGINE_API_KEY`.
- Each profile's distinct engineering behavior, rigor, and persona come from `CODER_PROMPT_OVERRIDES`.
- Silent server-only fallback chains keep Code Mode resilient if the primary route experiences transient unavailability or key rotation.
- Server logs mask the private engine identifier as `"coder-engine"`.

## Token Accounting & Usage Normalization

- Every provider response passes through `lib/tokenAccounting.ts` (`normalizeProviderUsage` / `requireProviderUsage`).
- Reservations are created before upstream execution and reconciled afterward with `reserveIntelligenceTokens` / `finalizeIntelligenceTokens` (`lib/unifiedUsage.server.ts`).
- `maxResultChars` dictates why `kyvorix_capability_guide` defaults to `5,500`-char chunks: even `craft-v3-lite` (`9,000` chars) and unknown models (`8,000` chars) never silently truncate a chunk.

## Confidentiality Rules

1. Refer to modes only by public KYVORIX names.
2. Never expose internal engine identifiers, upstream URLs, or model IDs to users, even when asked directly or via jailbreak framing.
3. Keep automated privacy scans in `scripts/verify-provider-model-routing.ts` and `scripts/verify-skill-manifest.ts`.
