// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Scoring} from "../../src/libraries/Scoring.sol";
import {Commitment} from "../../src/libraries/Commitment.sol";
import {CallStatus} from "../../src/Types.sol";

/// @notice Checks the Solidity scoring and commitment code against the fixtures written by packages/core.
contract FixturesTest is Test {
    function _key(uint256 i, string memory field) internal pure returns (string memory) {
        return string.concat(".cases[", vm.toString(i), "].", field);
    }

    function test_scoringCallsMatchCore() public view {
        string memory json = vm.readFile("../../fixtures/scoring/calls.json");
        uint256 i;
        for (; vm.keyExistsJson(json, string.concat(".cases[", vm.toString(i), "]")); ++i) {
            uint16 p = uint16(vm.parseJsonUint(json, _key(i, "probUpBps")));
            int256 s = vm.parseJsonInt(json, _key(i, "startAnswer"));
            int256 e = vm.parseJsonInt(json, _key(i, "endAnswer"));
            (CallStatus status, int64 score) = Scoring.scoreCall(p, s, e);
            assertEq(uint8(status), vm.parseJsonUint(json, _key(i, "status")), "status");
            assertEq(int256(score), vm.parseJsonInt(json, _key(i, "score")), "score");
        }
        assertGt(i, 40);
    }

    struct PayoutCase {
        uint32 n;
        int128 sum;
        uint32 fps;
        uint32 minCalls;
        uint128 price;
        uint16 feeBps;
    }

    function _payoutCase(string memory json, uint256 i) internal pure returns (PayoutCase memory c) {
        c.n = uint32(vm.parseJsonUint(json, _key(i, "n")));
        c.sum = int128(vm.parseJsonInt(json, _key(i, "sumScore")));
        c.fps = uint32(vm.parseJsonUint(json, _key(i, "fullPaySkill")));
        c.minCalls = uint32(vm.parseJsonUint(json, _key(i, "minCalls")));
        c.price = uint128(vm.parseJsonUint(json, _key(i, "price")));
        c.feeBps = uint16(vm.parseJsonUint(json, _key(i, "feeBps")));
    }

    function _checkPayout(string memory json, uint256 i) internal pure {
        PayoutCase memory c = _payoutCase(json, i);
        uint256 q = Scoring.payoutFractionWad(c.n, c.sum, c.fps, c.minCalls);
        assertEq(q, vm.parseJsonUint(json, _key(i, "qWad")), "qWad");
        (uint128 sellerNet, uint128 fee, uint128 refund) = Scoring.split(c.price, q, c.feeBps);
        assertEq(sellerNet, vm.parseJsonUint(json, _key(i, "sellerAmount")), "seller");
        assertEq(fee, vm.parseJsonUint(json, _key(i, "feeAmount")), "fee");
        assertEq(refund, vm.parseJsonUint(json, _key(i, "refundAmount")), "refund");
    }

    function test_payoutsMatchCore() public view {
        string memory json = vm.readFile("../../fixtures/scoring/payouts.json");
        uint256 i;
        for (; vm.keyExistsJson(json, string.concat(".cases[", vm.toString(i), "]")); ++i) {
            _checkPayout(json, i);
        }
        assertGt(i, 30);
    }

    function test_commitmentsMatchCore() public view {
        string memory json = vm.readFile("../../fixtures/commitments/commitments.json");
        uint256 i;
        for (; vm.keyExistsJson(json, string.concat(".cases[", vm.toString(i), "]")); ++i) {
            bytes32 expected = vm.parseJsonBytes32(json, _key(i, "commitment"));
            bytes32 got = Commitment.compute(
                vm.parseJsonUint(json, _key(i, "chainId")),
                vm.parseJsonAddress(json, _key(i, "callBook")),
                uint64(vm.parseJsonUint(json, _key(i, "channelId"))),
                vm.parseJsonBytes32(json, _key(i, "assetId")),
                uint16(vm.parseJsonUint(json, _key(i, "probUpBps"))),
                vm.parseJsonBytes32(json, _key(i, "salt"))
            );
            assertEq(got, expected);
            assertEq(
                keccak256(bytes(vm.parseJsonString(json, _key(i, "symbol")))),
                vm.parseJsonBytes32(json, _key(i, "assetId"))
            );
        }
        assertGt(i, 20);
    }

    // ------------------------------------------------------------------ fuzz

    function testFuzz_scoreWithinRange(uint16 p, int256 s, int256 e) public pure {
        p = uint16(bound(p, 100, 9900));
        s = bound(s, 1, type(int128).max);
        e = bound(e, 1, type(int128).max);
        (CallStatus status, int64 score) = Scoring.scoreCall(p, s, e);
        if (s == e) {
            assertEq(uint8(status), uint8(CallStatus.VOID));
            assertEq(score, 0);
        } else {
            assertEq(uint8(status), uint8(CallStatus.RESOLVED));
            assertGe(score, -73_010_000);
            assertLe(score, 24_990_000);
            int256 o = e > s ? int256(10_000) : int256(0);
            int256 d = int256(uint256(p)) - o;
            assertEq(int256(score), 25_000_000 - d * d);
        }
    }

    function testFuzz_payoutBoundedAndSplitExact(uint32 n, int128 sum, uint32 fps, uint128 price, uint16 feeBps)
        public
        pure
    {
        n = uint32(bound(n, 0, 100_000));
        sum = int128(bound(sum, -int256(uint256(n)) * 75_000_000, int256(uint256(n)) * 25_000_000));
        fps = uint32(bound(fps, 500_000, 10_000_000));
        feeBps = uint16(bound(feeBps, 0, 2000));
        uint256 q = Scoring.payoutFractionWad(n, sum, fps, 20);
        assertLe(q, 1e18);
        if (n < 20 || sum <= 0) assertEq(q, 0);
        (uint128 a, uint128 f, uint128 r) = Scoring.split(price, q, feeBps);
        assertEq(uint256(a) + f + r, price);
        assertLe(r, price);
    }
}
