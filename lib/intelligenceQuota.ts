export const TOKENS_PER_CREDIT = 1_000;

/** Convert integer provider-token measurements to exact 0.001-Credit display units. */
export function tokensToCredits(tokens: number): number {
  if (!Number.isFinite(tokens)) return 0;
  return Math.max(0, Math.ceil(tokens)) / TOKENS_PER_CREDIT;
}

export const FREE_DAILY_TOKEN_LIMIT = 500_000;

/** Shared daily allowance for Coder Mode, including Craft V5. */
export const CODER_DAILY_TOKEN_LIMIT = 120_000;

export const MAX_DAILY_TOKEN_LIMITS = {
  pro: 100_000,
  ultra: 250_000,
} as const;

export type PaidIntelligencePlan = keyof typeof MAX_DAILY_TOKEN_LIMITS;

export function getMaxDailyTokenLimit(plan: string | null | undefined): number {
  const normalized = (plan ?? "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(MAX_DAILY_TOKEN_LIMITS, normalized)
    ? MAX_DAILY_TOKEN_LIMITS[normalized as PaidIntelligencePlan]
    : 0;
}
