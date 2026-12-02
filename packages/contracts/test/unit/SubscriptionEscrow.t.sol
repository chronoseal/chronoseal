// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base} from "../Base.t.sol";
import {SubscriptionEscrow} from "../../src/SubscriptionEscrow.sol";
import {CallBook} from "../../src/CallBook.sol";
import {IChronosealConfig} from "../../src/interfaces/IChronosealConfig.sol";
import {Call, CallStatus, Subscription, SUB_ACTIVE, SUB_CLOSED, SUB_SETTLED} from "../../src/Types.sol";
import {Scoring} from "../../src/libraries/Scoring.sol";
import "../../src/Errors.sol";

contract SubscriptionEscrowTest is Base {
    uint64 internal ch;

    function setUp() public override {
        super.setUp();
        ch = _createChannel();
    }

    // ================================================================== subscribe

    function test_subscribeLocksPriceAndTakesSeat() public {
        uint256 balBefore = usdg.balanceOf(buyer);
        uint256 id = _subscribe(buyer, ch);
        Subscription memory s = escrow.subscription(id);
        assertEq(s.buyer, buyer);
        assertEq(s.channelId, ch);
        assertEq(s.price, PRICE);
        assertEq(s.deliveryKey, KEY);
        assertEq(s.startTime, block.timestamp);
        assertEq(s.endTime, block.timestamp + PERIOD);
        assertEq(s.startSeq, 0);
        assertEq(s.feeBps, 1000);
        assertEq(s.minCalls, 20);
        assertEq(s.state, SUB_ACTIVE);
        assertEq(usdg.balanceOf(buyer), balBefore - PRICE);
        assertEq(usdg.balanceOf(address(escrow)), PRICE);
        assertEq(escrow.totalEscrowed(), PRICE);
        assertEq(book.channel(ch).activeSubscribers, 1);
    }

    function test_subscribeRejects() public {
        vm.startPrank(buyer);
        usdg.approve(address(escrow), type(uint256).max);
        vm.expectRevert(InvalidDeliveryKey.selector);
        escrow.subscribe(ch, bytes32(0), PRICE);
        vm.expectRevert(abi.encodeWithSelector(PriceAboveMax.selector, PRICE));
        escrow.subscribe(ch, KEY, PRICE - 1);
        vm.expectRevert(ChannelNotFound.selector);
        escrow.subscribe(99, KEY, PRICE);
        vm.stopPrank();

        vm.prank(seller);
        book.setAcceptingSubscribers(ch, false);
        vm.prank(buyer);
        vm.expectRevert(NotAccepting.selector);
        escrow.subscribe(ch, KEY, PRICE);

        vm.prank(seller);
        book.retire(ch);
        vm.prank(buyer);
        vm.expectRevert(ChannelIsRetired.selector);
        escrow.subscribe(ch, KEY, PRICE);
    }

    function test_constructorRejectsZero() public {
        vm.expectRevert(ZeroAddress.selector);
        new SubscriptionEscrow(IChronosealConfig(address(0)), book);
        vm.expectRevert(ZeroAddress.selector);
        new SubscriptionEscrow(IChronosealConfig(address(config)), CallBook(address(0)));
    }

    function test_subscribeNeedsAllowance() public {
        vm.prank(buyer);
        vm.expectRevert();
        escrow.subscribe(ch, KEY, PRICE);
    }

    function test_channelFull() public {
        uint64 small = _createChannel(_sortedAssets(), HORIZON, PERIOD, 12, 1, PRICE, FULL_PAY);
        _subscribe(buyer, small);
        vm.startPrank(buyer2);
        usdg.approve(address(escrow), PRICE);
        vm.expectRevert(ChannelFull.selector);
        escrow.subscribe(small, KEY, PRICE);
        vm.stopPrank();
    }

    function test_subscribeWithPermit() public {
        (address owner, uint256 pk) = makeAddrAndKey("permitBuyer");
        usdg.mint(owner, PRICE);
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                owner,
                address(escrow),
                uint256(PRICE),
                usdg.nonces(owner),
                deadline
            )
        );
        (uint8 v, bytes32 r, bytes32 sig) =
            vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", usdg.DOMAIN_SEPARATOR(), structHash)));
        vm.prank(owner);
        uint256 id = escrow.subscribeWithPermit(ch, KEY, PRICE, deadline, v, r, sig);
        assertEq(escrow.subscription(id).buyer, owner);
        assertEq(usdg.balanceOf(owner), 0);
    }

    // ================================================================== delivery key and close

    function test_setDeliveryKey() public {
        uint256 id = _subscribe(buyer, ch);
        vm.prank(anyone);
        vm.expectRevert(NotBuyer.selector);
        escrow.setDeliveryKey(id, bytes32(uint256(2)));
        vm.startPrank(buyer);
        vm.expectRevert(InvalidDeliveryKey.selector);
        escrow.setDeliveryKey(id, bytes32(0));
        escrow.setDeliveryKey(id, bytes32(uint256(2)));
        vm.stopPrank();
        assertEq(escrow.subscription(id).deliveryKey, bytes32(uint256(2)));
        vm.warp(block.timestamp + PERIOD);
        escrow.closePeriod(id);
        vm.prank(buyer);
        vm.expectRevert(NotActive.selector);
        escrow.setDeliveryKey(id, bytes32(uint256(3)));
    }

    function test_closePeriodReleasesSeat() public {
        uint256 id = _subscribe(buyer, ch);
        vm.warp(block.timestamp + PERIOD - 1);
        vm.expectRevert(TooEarly.selector);
        escrow.closePeriod(id);
        vm.warp(block.timestamp + 1);
        vm.prank(anyone);
        escrow.closePeriod(id);
        assertEq(escrow.subscription(id).state, SUB_CLOSED);
        assertEq(book.channel(ch).activeSubscribers, 0);
        vm.expectRevert(NotActive.selector);
        escrow.closePeriod(id);
        vm.expectRevert(NotActive.selector);
        escrow.closePeriod(999);
    }

    // ================================================================== settlement

    function _makeCalls(uint256 count, uint256 upEvery) internal {
        for (uint256 i; i < count; ++i) {
            bool up = i % upEvery != 0;
            _commitAndResolve(ch, ETH, 7000, 3000e8, up ? int256(3001e8) : int256(2999e8));
        }
    }

    function _expected(uint256 subId) internal view returns (uint32 n, int128 sum) {
        Subscription memory s = escrow.subscription(subId);
        for (uint64 q = s.startSeq; q < s.endSeq; ++q) {
            Call memory k = book.call_(book.callIdAt(ch, q));
            if (k.status != CallStatus.VOID) {
                n++;
                sum += k.score;
            }
        }
    }

    function test_fullLifecyclePaysBySkill() public {
        uint256 id = _subscribe(buyer, ch);
        _makeCalls(25, 5); // 20 up at 70%, 5 down
        Subscription memory s = escrow.subscription(id);
        vm.warp(s.endTime + HORIZON);
        uint64 endSeq = book.channel(ch).callCount;
        vm.prank(anyone);
        escrow.accumulate(id, endSeq, 500);
        (uint32 n, int128 sum) = _expected(id);
        assertEq(escrow.subscription(id).n, n);
        assertEq(escrow.subscription(id).sumScore, sum);

        uint256 q = Scoring.payoutFractionWad(n, sum, FULL_PAY, 20);
        (uint128 sellerAmt, uint128 fee, uint128 refund) = Scoring.split(PRICE, q, 1000);
        uint256 buyerBefore = usdg.balanceOf(buyer);
        vm.prank(anyone);
        escrow.finalize(id);
        assertGt(q, 0);
        assertEq(usdg.balanceOf(seller), sellerAmt);
        assertEq(usdg.balanceOf(treasury), fee);
        assertEq(usdg.balanceOf(buyer), buyerBefore + refund);
        assertEq(uint256(sellerAmt) + fee + refund, PRICE);
        assertEq(usdg.balanceOf(address(escrow)), 0);
        assertEq(escrow.totalEscrowed(), 0);
        assertEq(escrow.subscription(id).state, SUB_SETTLED);
        assertEq(book.channel(ch).activeSubscribers, 0, "accumulate closes the seat");

        vm.expectRevert(AlreadySettled.selector);
        escrow.finalize(id);
        vm.expectRevert(AlreadySettled.selector);
        escrow.accumulate(id, endSeq, 1);
    }

    function test_noSkillMeansFullRefund() public {
        uint256 id = _subscribe(buyer, ch);
        _makeCalls(24, 2); // half wrong at 70%: negative skill
        vm.warp(escrow.subscription(id).endTime + HORIZON);
        escrow.accumulate(id, book.channel(ch).callCount, 500);
        uint256 before = usdg.balanceOf(buyer);
        escrow.finalize(id);
        assertEq(usdg.balanceOf(buyer), before + PRICE);
        assertEq(usdg.balanceOf(seller), 0);
    }

    function test_tooFewCallsMeansFullRefund() public {
        uint256 id = _subscribe(buyer, ch);
        _makeCalls(19, 100); // all right but under the minimum
        vm.warp(escrow.subscription(id).endTime + HORIZON);
        escrow.accumulate(id, book.channel(ch).callCount, 500);
        uint256 before = usdg.balanceOf(buyer);
        escrow.finalize(id);
        assertEq(usdg.balanceOf(buyer), before + PRICE);
    }

    function test_onlyCallsInsideThePeriodCount() public {
        _makeCalls(3, 100); // before subscribing
        uint256 id = _subscribe(buyer, ch);
        assertEq(escrow.subscription(id).startSeq, 3);
        _makeCalls(21, 100);
        Subscription memory s = escrow.subscription(id);
        vm.warp(s.endTime);
        _commit(ch, ETH, 9000, _salt()); // committed at endTime: outside the window
        vm.warp(s.endTime + HORIZON);
        uint64 endSeq = book.channel(ch).callCount - 1;
        escrow.accumulate(id, endSeq, 500);
        assertEq(escrow.subscription(id).n, 21);
    }

    function test_endSeqMustBeProven() public {
        uint256 id = _subscribe(buyer, ch);
        _makeCalls(3, 100);
        Subscription memory s = escrow.subscription(id);
        vm.warp(s.endTime);
        _commit(ch, ETH, 9000, _salt());
        vm.warp(s.endTime + HORIZON);
        vm.expectRevert(BadEndSeq.selector);
        escrow.accumulate(id, 2, 500); // too short: call 2 was committed before the end
        vm.expectRevert(BadEndSeq.selector);
        escrow.accumulate(id, 4, 500); // too long: call 3 was committed at the end
        vm.expectRevert(BadEndSeq.selector);
        escrow.accumulate(id, 5, 500); // beyond the channel's calls
        escrow.accumulate(id, 3, 500);
        assertEq(escrow.subscription(id).endSeq, 3);
    }

    function test_accumulateTiming() public {
        uint256 id = _subscribe(buyer, ch);
        vm.warp(escrow.subscription(id).endTime + HORIZON - 1);
        vm.expectRevert(TooEarly.selector);
        escrow.accumulate(id, 0, 10);
        vm.warp(block.timestamp + 1);
        vm.expectRevert(ParamOutOfBounds.selector);
        escrow.accumulate(id, 0, 0);
        vm.expectRevert(NotAccumulated.selector);
        escrow.finalize(id);
    }

    function test_accumulateInChunks() public {
        uint256 id = _subscribe(buyer, ch);
        _makeCalls(25, 5);
        vm.warp(escrow.subscription(id).endTime + HORIZON);
        uint64 endSeq = book.channel(ch).callCount;
        escrow.accumulate(id, endSeq, 10);
        assertEq(escrow.subscription(id).cursor, 10);
        vm.expectRevert(NotAccumulated.selector);
        escrow.finalize(id);
        escrow.accumulate(id, 0, 10); // endSeq is ignored after the first call
        escrow.accumulate(id, 0, 10);
        assertEq(escrow.subscription(id).cursor, 25);
        (uint32 n, int128 sum) = _expected(id);
        assertEq(escrow.subscription(id).n, n);
        assertEq(escrow.subscription(id).sumScore, sum);
        escrow.finalize(id);
    }

    function test_unresolvedCallBlocksThenExpiresInline() public {
        uint256 id = _subscribe(buyer, ch);
        _makeCalls(20, 100);
        _commit(ch, ETH, 9000, _salt()); // never revealed
        uint256 committedAt = block.timestamp;
        Subscription memory s = escrow.subscription(id);
        ethFeed.push(3000e8, committedAt + HORIZON + 1);
        btcFeed.push(90_000e8, committedAt + HORIZON + 1);
        vm.warp(s.endTime + HORIZON);
        uint64 endSeq = book.channel(ch).callCount;
        vm.expectRevert(abi.encodeWithSelector(CallNotFinal.selector, uint64(20)));
        escrow.accumulate(id, endSeq, 500);
        vm.warp(committedAt + HORIZON + 7 days + 1);
        escrow.accumulate(id, endSeq, 500);
        Call memory k = book.call_(book.callIdAt(ch, 20));
        assertEq(uint8(k.status), uint8(CallStatus.UNREVEALED));
        assertEq(escrow.subscription(id).n, 21);
        (, int128 sum) = _expected(id);
        assertEq(escrow.subscription(id).sumScore, sum);
    }

    function test_parametersAreSnapshotted() public {
        uint256 id = _subscribe(buyer, ch);
        config.setProtocolFeeBps(2000);
        config.setMinCallsPerPeriod(200);
        _makeCalls(20, 100);
        vm.warp(escrow.subscription(id).endTime + HORIZON);
        escrow.accumulate(id, book.channel(ch).callCount, 500);
        escrow.finalize(id);
        Subscription memory s = escrow.subscription(id);
        uint256 q = Scoring.payoutFractionWad(s.n, s.sumScore, FULL_PAY, 20);
        (, uint128 fee,) = Scoring.split(PRICE, q, 1000);
        assertGt(q, 0);
        assertEq(usdg.balanceOf(treasury), fee);
    }

    function test_priceChangeAffectsOnlyNewSubscribers() public {
        uint256 first = _subscribe(buyer, ch);
        vm.prank(seller);
        book.setPrice(ch, 40e6);
        assertEq(escrow.subscription(first).price, PRICE);
        vm.startPrank(buyer2);
        usdg.approve(address(escrow), 40e6);
        uint256 second = escrow.subscribe(ch, KEY, 40e6);
        vm.stopPrank();
        assertEq(escrow.subscription(second).price, 40e6);
    }

    function test_sellerRetiringMidPeriodRefundsBuyer() public {
        uint256 id = _subscribe(buyer, ch);
        _makeCalls(5, 100);
        vm.prank(seller);
        book.retire(ch);
        vm.warp(escrow.subscription(id).endTime + HORIZON);
        escrow.accumulate(id, book.channel(ch).callCount, 500);
        uint256 before = usdg.balanceOf(buyer);
        escrow.finalize(id);
        assertEq(usdg.balanceOf(buyer), before + PRICE);
    }
}
