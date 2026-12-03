import {
  BASELINE_BRIER,
  BRIER_SCALE,
  FULL_PAY_SKILL_MAX,
  FULL_PAY_SKILL_MIN,
  PROB_MAX_BPS,
  PROB_MIN_BPS,
  UNREVEALED_SCORE,
  brierBps2,
  scoreFromBrier,
} from "@chronoseal/core";
import { formatScoreUnits } from "@chronoseal/ui";

const scale = Number(BRIER_SCALE);

/** Numbers quoted on the scoring page, derived from the protocol constants so the text can't drift from the contracts. */
export const SCORING_FACTS = {
  probMin: PROB_MIN_BPS / 100,
  probMax: PROB_MAX_BPS / 100,
  baseline: Number(BASELINE_BRIER) / scale,
  best: formatScoreUnits(scoreFromBrier(brierBps2(PROB_MAX_BPS, true))),
  worst: formatScoreUnits(scoreFromBrier(brierBps2(PROB_MAX_BPS, false))),
  unopened: formatScoreUnits(UNREVEALED_SCORE),
  fullPayBrierBest: 0.25 - FULL_PAY_SKILL_MAX / scale,
  fullPayBrierEasiest: 0.25 - FULL_PAY_SKILL_MIN / scale,
};
