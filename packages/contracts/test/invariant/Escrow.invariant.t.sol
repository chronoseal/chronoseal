// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Base} from "../Base.t.sol";
import {CallBook} from "../../src/CallBook.sol";
import {SubscriptionEscrow} from "../../src/SubscriptionEscrow.sol";
import {Call, CallStatus, Channel, Subscription, SUB_SETTLED} from "../../src/Types.sol";
import {MockAggregatorProxy} from "../mocks/MockAggregator.sol";
import {MockUSDG} from "../mocks/MockUSDG.sol";

/// @notice Drives random subscribe / commit / resolve / expire / settle sequences.
contract EscrowHandler is Test {
    CallBook internal book;
    SubscriptionEscrow internal escrow;
    MockUSDG internal usdg;
    MockAggregatorProxy internal feed;
    uint64 internal ch;
    address internal seller;
    bytes32 internal assetId;

    address[] internal buyers;
    uint256[] public subIds;
    uint256[] public callIds;
    mapping(uint256 => bytes32) internal salts;
    mapping(uint256 => uint16) internal probs;
    mapping(uint256 => bool) public wasFinal;
    mapping(uint256 => int64) public finalScore;
    uint256 public settledCount;
    uint256 public paidOut;

    constructor(
        CallBook book_,
        SubscriptionEscrow escrow_,
        MockUSDG usdg_,
        MockAggregatorProxy feed_,
        uint64 ch_,
        address seller_,
        bytes32 assetId_
    ) {
        book = book_;
        escrow = escrow_;
        usdg = usdg_;
        feed = feed_;
        ch = ch_;
        seller = seller_;
        assetId = assetId_;
        for (uint256 i; i < 5; ++i) {
            address b = makeAddr(string.concat("b", vm.toString(i)));
            buyers.push(b);
            usdg.mint(b, 1e15);
            vm.prank(b);
            usdg.approve(address(escrow), type(uint256).max);
        }
    }

    function subscribe(uint256 who) external {
        address b = buyers[who % buyers.length];
        Channel memory c = book.channel(ch);
        if (c.activeSubscribers >= c.maxSubscribers) return;
        vm.prank(b);
        subIds.push(escrow.subscribe(ch, bytes32(uint256(1)), type(uint128).max));
    }

    function commit(uint16 p, uint256 saltSeed) external {
        if (book.callsToday(ch) >= book.channel(ch).maxCallsPerDay) return;
        p = uint16(bound(p, 100, 9900));
        bytes32 salt = keccak256(abi.encode(saltSeed, callIds.length));
        bytes32 c = book.commitmentOf(ch, assetId, p, salt);
        vm.prank(seller);
        uint256 id = book.commitCall(ch, c, hex"01");
        callIds.push(id);
        salts[id] = salt;
        probs[id] = p;
        feed.push(int256(1000 + (saltSeed % 50)), block.timestamp + 1);
    }

    function warp(uint256 secs) external {
        secs = bound(secs, 1 minutes, 2 days);
        vm.warp(block.timestamp + secs);
        feed.push(int256(1000 + (secs % 50)), block.timestamp);
    }

    function resolve(uint256 idx) external {
        if (callIds.length == 0) return;
        uint256 id = callIds[idx % callIds.length];
        Call memory k = book.call_(id);
        if (k.status != CallStatus.COMMITTED) return;
        Channel memory c = book.channel(ch);
        if (block.timestamp < k.committedAt + c.horizon || block.timestamp > k.committedAt + c.horizon + 7 days) {
            return;
        }
        (uint80 r0, bool ok0) = _firstAtOrAfter(k.committedAt);
        (uint80 r1, bool ok1) = _firstAtOrAfter(k.committedAt + c.horizon);
        if (!ok0 || !ok1) return;
        try book.resolve(id, assetId, probs[id], salts[id], r0, r1) {
            _record(id);
        } catch {}
    }

    function expire(uint256 idx) external {
        if (callIds.length == 0) return;
        uint256 id = callIds[idx % callIds.length];
        try book.expire(id) {
            _record(id);
        } catch {}
    }

    function settle(uint256 idx) external {
        if (subIds.length == 0) return;
        uint256 id = subIds[idx % subIds.length];
        Subscription memory s = escrow.subscription(id);
        if (s.state == SUB_SETTLED) return;
        uint64 endSeq = _endSeq(s);
        for (uint64 q = s.startSeq; q < endSeq; ++q) {
            uint256 cid = book.callIdAt(ch, q);
            this.resolve(cid - 1);
            this.expire(cid - 1);
        }
        try escrow.accumulate(id, endSeq, 1000) {}
        catch {
            return;
        }
        uint256 before = usdg.balanceOf(address(escrow));
        try escrow.finalize(id) {
            settledCount++;
            paidOut += before - usdg.balanceOf(address(escrow));
            assertEq(before - usdg.balanceOf(address(escrow)), s.price, "settlement pays out exactly the price");
        } catch {}
        for (uint256 i; i < callIds.length; ++i) {
            if (!wasFinal[callIds[i]] && book.call_(callIds[i]).status != CallStatus.COMMITTED) _record(callIds[i]);
        }
    }

    function callCount() external view returns (uint256) {
        return callIds.length;
    }

    function subCount() external view returns (uint256) {
        return subIds.length;
    }

    function _record(uint256 id) internal {
        wasFinal[id] = true;
        finalScore[id] = book.call_(id).score;
    }

    function _endSeq(Subscription memory s) internal view returns (uint64 e) {
        uint64 n = book.channel(ch).callCount;
        e = s.startSeq;
        while (e < n && book.call_(book.callIdAt(ch, e)).committedAt < s.endTime) e++;
    }

    function _firstAtOrAfter(uint256 t) internal view returns (uint80, bool) {
        uint16 phase = feed.phaseId();
        (uint80 latest,,, uint256 updatedAt,) = feed.latestRoundData();
        if (updatedAt < t) return (0, false);
        uint64 hi = uint64(latest);
        uint64 lo = 1;
        while (lo < hi) {
            uint64 mid = (lo + hi) / 2;
            (,,, uint256 u,) = feed.getRoundData(uint80((uint256(phase) << 64) | mid));
            if (u >= t) hi = mid;
            else lo = mid + 1;
        }
        return (uint80((uint256(phase) << 64) | lo), true);
    }
}

contract EscrowInvariantTest is Base {
    EscrowHandler internal handler;
    uint64 internal ch;

    function setUp() public override {
        super.setUp();
        bytes32[] memory ids = new bytes32[](1);
        ids[0] = ETH;
        ch = _createChannel(ids, 1 hours, PERIOD, 96, 3, PRICE, 500_000);
        handler = new EscrowHandler(book, escrow, usdg, ethFeed, ch, seller, ETH);
        targetContract(address(handler));
    }

    /// Escrow holds exactly the sum of unsettled prices.
    function invariant_balanceEqualsUnsettled() public view {
        uint256 sum;
        for (uint256 i; i < handler.subCount(); ++i) {
            Subscription memory s = escrow.subscription(handler.subIds(i));
            if (s.state != SUB_SETTLED) sum += s.price;
        }
        assertEq(usdg.balanceOf(address(escrow)), sum);
        assertEq(escrow.totalEscrowed(), sum);
    }

    /// A scripted run through the handler reaches settlement, so the invariants above cover real payouts.
    function test_handlerReachesSettlement() public {
        handler.subscribe(0);
        handler.subscribe(1);
        for (uint256 i; i < 30; ++i) {
            handler.commit(uint16(6000 + i * 50), i);
            handler.warp(2 hours);
        }
        handler.warp(2 days);
        handler.warp(2 days);
        handler.warp(2 days);
        handler.warp(2 days);
        handler.settle(0);
        handler.settle(1);
        assertEq(handler.settledCount(), 2);
        invariant_balanceEqualsUnsettled();
        invariant_finalCallsStayFinal();
    }

    /// Seats never exceed the channel limit.
    function invariant_seatsWithinLimit() public view {
        Channel memory c = book.channel(ch);
        assertLe(c.activeSubscribers, c.maxSubscribers);
    }

    /// A final call never returns to COMMITTED and its score never changes.
    function invariant_finalCallsStayFinal() public view {
        for (uint256 i; i < handler.callCount(); ++i) {
            uint256 id = i + 1;
            if (handler.wasFinal(id)) {
                Call memory k = book.call_(id);
                assertTrue(k.status != CallStatus.COMMITTED);
                assertEq(k.score, handler.finalScore(id));
            }
        }
    }
}
