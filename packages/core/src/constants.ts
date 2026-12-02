/** Robinhood Chain mainnet chain ID. */
export const CHAIN_ID = 4663;

/** Allowed call horizons in seconds: 1h, 4h, 24h, 7d. Fixed in the contracts. */
export const HORIZONS = [3600, 14400, 86400, 604800] as const;
export type Horizon = (typeof HORIZONS)[number];

/** Allowed subscription periods in seconds: 7d, 30d. Fixed in the contracts. */
export const PERIODS = [604800, 2592000] as const;
export type Period = (typeof PERIODS)[number];

export const HORIZON_LABELS: Record<Horizon, "1h" | "4h" | "24h" | "7d"> = {
  3600: "1h",
  14400: "4h",
  86400: "24h",
  604800: "7d",
};

export const PERIOD_LABELS: Record<Period, "7d" | "30d"> = {
  604800: "7d",
  2592000: "30d",
};

/** Probabilities are expressed in basis points (1% = 100). */
export const BPS = 10_000n;
export const PROB_MIN_BPS = 100;
export const PROB_MAX_BPS = 9_900;

/** One full Brier unit (outcome error of 1.0) expressed in bps squared. */
export const BRIER_SCALE = 100_000_000n;

/** Brier score of a 50% call, in bps squared. */
export const BASELINE_BRIER = 25_000_000n;

/** Score assigned to a call whose time-locked ciphertext never produced a valid reveal. */
export const UNREVEALED_SCORE = -75_000_000n;

/** Bounds for a channel's full-pay skill (score units per call). */
export const FULL_PAY_SKILL_MIN = 500_000;
export const FULL_PAY_SKILL_MAX = 10_000_000;

/** Fixed-point unit used for the payout fraction. */
export const WAD = 10n ** 18n;

/** Protocol parameter defaults and hard bounds (mirrors ChronosealConfig). */
export const PROTOCOL_FEE_BPS_DEFAULT = 1_000;
export const PROTOCOL_FEE_BPS_MAX = 2_000;
export const RESOLVE_WINDOW_DEFAULT = 7 * 86_400;
export const RESOLVE_WINDOW_MIN = 2 * 86_400;
export const RESOLVE_WINDOW_MAX = 14 * 86_400;
export const MIN_CALLS_DEFAULT = 20;
export const MIN_CALLS_MIN = 5;
export const MIN_CALLS_MAX = 200;

/** Channel limits enforced by CallBook. */
export const MAX_ASSETS_PER_CHANNEL = 20;
export const MAX_CALLS_PER_DAY_MIN = 1;
export const MAX_CALLS_PER_DAY_MAX = 96;
export const MAX_SUBSCRIBERS_MIN = 1;
export const MAX_SUBSCRIBERS_MAX = 1_000;
export const TLOCK_CIPHERTEXT_MAX_BYTES = 2_048;

/** Number of scored calls needed before a channel gets a verdict. */
export const VERDICT_MIN_RESOLVED = 30;

/** Default calls-per-UTC-day cap suggested for each horizon. */
export const DEFAULT_CALLS_PER_DAY: Record<Horizon, number> = {
  3600: 24,
  14400: 12,
  86400: 4,
  604800: 1,
};
