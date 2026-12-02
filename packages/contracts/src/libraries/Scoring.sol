// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CallStatus} from "../Types.sol";

/// @notice Scoring and settlement math. Must match packages/core/src/scoring.ts exactly (shared fixtures).
library Scoring {
    int256 internal constant BPS = 10_000;
    int256 internal constant BASELINE_BRIER = 25_000_000;
    int64 internal constant UNREVEALED_SCORE = -75_000_000;
    uint16 internal constant PROB_MIN_BPS = 100;
    uint16 internal constant PROB_MAX_BPS = 9900;
    uint256 internal constant WAD = 1e18;
    uint32 internal constant FULL_PAY_SKILL_MIN = 500_000;
    uint32 internal constant FULL_PAY_SKILL_MAX = 10_000_000;

    function isValidProbability(uint16 probUpBps) internal pure returns (bool) {
        return probUpBps >= PROB_MIN_BPS && probUpBps <= PROB_MAX_BPS;
    }

    /// @return status RESOLVED or VOID (equal prices)
    /// @return score baseline Brier minus the call's Brier, in bps squared; 0 when VOID
    function scoreCall(uint16 probUpBps, int256 startAnswer, int256 endAnswer)
        internal
        pure
        returns (CallStatus status, int64 score)
    {
        if (endAnswer == startAnswer) return (CallStatus.VOID, 0);
        int256 o = endAnswer > startAnswer ? BPS : int256(0);
        int256 d = int256(uint256(probUpBps)) - o;
        // forge-lint: disable-next-line(unsafe-typecast)
        score = int64(BASELINE_BRIER - d * d);
        status = CallStatus.RESOLVED;
    }

    /// @notice Payout fraction in WAD: 0 below minCalls, else clamp(S / (n * fullPaySkill), 0, 1).
    function payoutFractionWad(uint32 n, int128 sumScore, uint32 fullPaySkill, uint32 minCalls)
        internal
        pure
        returns (uint256)
    {
        if (n < minCalls || n == 0 || sumScore <= 0) return 0;
        uint256 q = (uint256(uint128(sumScore)) * WAD) / (uint256(n) * uint256(fullPaySkill));
        return q > WAD ? WAD : q;
    }

    /// @notice Splits a price; sellerNet + fee + refund == price.
    function split(uint128 price, uint256 qWad, uint16 feeBps)
        internal
        pure
        returns (uint128 sellerNet, uint128 fee, uint128 refund)
    {
        uint256 gross = (uint256(price) * qWad) / WAD;
        // The fee is a share of the floored seller amount by design; both floors favour the buyer.
        // slither-disable-next-line divide-before-multiply
        uint256 f = (gross * feeBps) / uint256(BPS);
        // casts are safe: gross <= price because qWad <= WAD
        // forge-lint: disable-next-line(unsafe-typecast)
        sellerNet = uint128(gross - f);
        // forge-lint: disable-next-line(unsafe-typecast)
        fee = uint128(f);
        // forge-lint: disable-next-line(unsafe-typecast)
        refund = price - uint128(gross);
    }
}
