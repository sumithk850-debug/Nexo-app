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

/** Relative Free Credit weights for Free-tier chat modes. Light uses more credits than Low and Medium. */
export const FREE_MODE_CREDIT_MULTIPLIERS = {
  low: 1,
  medium: 1,
  light: 1.5,
} as const;

export type FreeCreditMode = keyof typeof FREE_MODE_CREDIT_MULTIPLIERS;

/** Scale provider-reported token usage into Free Credit tokens for the active Free-tier mode. */
export function scaleFreeModeTokens(tokens: number, mode: FreeCreditMode): number {
  if (!Number.isFinite(tokens) || tokens <= 0) return 0;
  return Math.max(0, Math.ceil(tokens * FREE_MODE_CREDIT_MULTIPLIERS[mode]));
}

/** Max raw tokens that can fit inside a remaining Free Credit budget for the active Free-tier mode. */
export function maxRawTokensForFreeBudget(remainingFreeTokens: number, mode: FreeCreditMode): number {
  if (!Number.isFinite(remainingFreeTokens) || remainingFreeTokens <= 0) return 0;
  return Math.max(0, Math.floor(remainingFreeTokens / FREE_MODE_CREDIT_MULTIPLIERS[mode]));
}
