// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base} from "../Base.t.sol";
import {CallBook} from "../../src/CallBook.sol";
import {Call, CallStatus, Channel} from "../../src/Types.sol";
import {IChronosealConfig} from "../../src/interfaces/IChronosealConfig.sol";
import {MockAggregatorProxy} from "../mocks/MockAggregator.sol";
import {Asset, AssetClass} from "../../src/Types.sol";
import "../../src/Errors.sol";

contract CallBookTest is Base {
    uint64 internal ch;

    function setUp() public override {
        super.setUp();
        ch = _createChannel();
    }

    // ================================================================== wiring

    function test_escrowSetOnce() public {
        CallBook b = new CallBook(IChronosealConfig(address(config)));
        vm.prank(anyone);
        vm.expectRevert(NotDeployer.selector);
        b.setEscrow(anyone);
        vm.expectRevert(ZeroAddress.selector);
        b.setEscrow(address(0));
        b.setEscrow(anyone);
        vm.expectRevert(EscrowAlreadySet.selector);
        b.setEscrow(address(1));
    }

    function test_seatHooksOnlyEscrow() public {
        vm.expectRevert(NotEscrow.selector);
        book.onSubscribe(ch);
        vm.expectRevert(NotEscrow.selector);
        book.onClose(ch);
    }

    // ================================================================== channels

    function test_createChannelStoresTerms() public view {
        Channel memory c = book.channel(ch);
        assertEq(c.seller, seller);
        assertEq(c.horizon, HORIZON);
        assertEq(c.periodLength, PERIOD);
        assertEq(c.pricePerPeriod, PRICE);
        assertEq(c.fullPaySkill, FULL_PAY);
        assertTrue(c.acceptingSubscribers);
        assertFalse(c.retired);
        assertEq(c.assetSetHash, keccak256(abi.encode(_sortedAssets())));
        assertEq(book.channelAssets(ch).length, 2);
        assertEq(book.channelCount(), 1);
    }

    function test_createChannelRejectsBadTerms() public {
        bytes32[] memory ids = _sortedAssets();
        vm.startPrank(seller);
        vm.expectRevert(InvalidChannelTerms.selector);
        book.createChannel(ids, 7200, PERIOD, 12, 50, PRICE, FULL_PAY, "u", "h");
        vm.expectRevert(InvalidChannelTerms.selector);
        book.createChannel(ids, HORIZON, 1 days, 12, 50, PRICE, FULL_PAY, "u", "h");
        vm.expectRevert(InvalidChannelTerms.selector);
        book.createChannel(ids, HORIZON, PERIOD, 0, 50, PRICE, FULL_PAY, "u", "h");
        vm.expectRevert(InvalidChannelTerms.selector);
        book.createChannel(ids, HORIZON, PERIOD, 97, 50, PRICE, FULL_PAY, "u", "h");
        vm.expectRevert(InvalidChannelTerms.selector);
        book.createChannel(ids, HORIZON, PERIOD, 12, 0, PRICE, FULL_PAY, "u", "h");
        vm.expectRevert(InvalidChannelTerms.selector);
        book.createChannel(ids, HORIZON, PERIOD, 12, 1001, PRICE, FULL_PAY, "u", "h");
        vm.expectRevert(InvalidChannelTerms.selector);
        book.createChannel(ids, HORIZON, PERIOD, 12, 50, 1e6 - 1, FULL_PAY, "u", "h");
        vm.expectRevert(InvalidChannelTerms.selector);
        book.createChannel(ids, HORIZON, PERIOD, 12, 50, PRICE, 499_999, "u", "h");
        vm.expectRevert(InvalidChannelTerms.selector);
        book.createChannel(ids, HORIZON, PERIOD, 12, 50, PRICE, 10_000_001, "u", "h");
        vm.expectRevert(InvalidMetadata.selector);
        book.createChannel(ids, HORIZON, PERIOD, 12, 50, PRICE, FULL_PAY, "", "h");
        vm.expectRevert(InvalidMetadata.selector);
        book.createChannel(ids, HORIZON, PERIOD, 12, 50, PRICE, FULL_PAY, "u", bytes32(0));
        vm.stopPrank();
    }

    function test_createChannelRejectsBadAssets() public {
        bytes32[] memory ids = _sortedAssets();
        bytes32[] memory unsorted = new bytes32[](2);
        (unsorted[0], unsorted[1]) = (ids[1], ids[0]);
        bytes32[] memory dup = new bytes32[](2);
        (dup[0], dup[1]) = (ids[0], ids[0]);
        bytes32[] memory unknown = new bytes32[](1);
        unknown[0] = keccak256("DOGE/USD");
        bytes32[] memory none = new bytes32[](0);
        bytes32[] memory tooMany = new bytes32[](21);
        vm.startPrank(seller);
        vm.expectRevert(InvalidAssets.selector);
        book.createChannel(unsorted, HORIZON, PERIOD, 12, 50, PRICE, FULL_PAY, "u", "h");
        vm.expectRevert(InvalidAssets.selector);
        book.createChannel(dup, HORIZON, PERIOD, 12, 50, PRICE, FULL_PAY, "u", "h");
        vm.expectRevert(InvalidAssets.selector);
        book.createChannel(unknown, HORIZON, PERIOD, 12, 50, PRICE, FULL_PAY, "u", "h");
        vm.expectRevert(InvalidAssets.selector);
        book.createChannel(none, HORIZON, PERIOD, 12, 50, PRICE, FULL_PAY, "u", "h");
        vm.expectRevert(InvalidAssets.selector);
        book.createChannel(tooMany, HORIZON, PERIOD, 12, 50, PRICE, FULL_PAY, "u", "h");
        vm.stopPrank();
        config.setAssetEnabled(ETH, false);
        vm.prank(seller);
        vm.expectRevert(InvalidAssets.selector);
        book.createChannel(ids, HORIZON, PERIOD, 12, 50, PRICE, FULL_PAY, "u", "h");
    }

    function test_sellerControls() public {
        vm.prank(anyone);
        vm.expectRevert(NotSeller.selector);
        book.setPrice(ch, 30e6);
        vm.expectRevert(ChannelNotFound.selector);
        book.setPrice(99, 30e6);

        vm.startPrank(seller);
        book.setPrice(ch, 30e6);
        assertEq(book.channel(ch).pricePerPeriod, 30e6);
        vm.expectRevert(InvalidChannelTerms.selector);
        book.setPrice(ch, 0);
        book.setAcceptingSubscribers(ch, false);
        assertFalse(book.channel(ch).acceptingSubscribers);
        book.setMetadata(ch, "https://assets.example/n.json", keccak256("n"));
        assertEq(book.channel(ch).metadataHash, keccak256("n"));
        book.retire(ch);
        assertTrue(book.channel(ch).retired);
        vm.expectRevert(ChannelIsRetired.selector);
        book.retire(ch);
        vm.expectRevert(ChannelIsRetired.selector);
        book.setAcceptingSubscribers(ch, true);
        vm.expectRevert(ChannelIsRetired.selector);
        book.commitCall(ch, keccak256("c"), CT);
        vm.stopPrank();
    }

    // ================================================================== commits

    function test_commitRecordsCall() public {
        bytes32 salt = _salt();
        bytes32 c = book.commitmentOf(ch, ETH, 7200, salt);
        vm.expectEmit(true, true, true, true);
        emit CallBook.CallCommitted(1, ch, 0, seller, c, CT);
        vm.prank(seller);
        uint256 id = book.commitCall(ch, c, CT);
        Call memory k = book.call_(id);
        assertEq(id, 1);
        assertEq(k.channelId, ch);
        assertEq(k.seq, 0);
        assertEq(k.committedAt, block.timestamp);
        assertEq(uint8(k.status), uint8(CallStatus.COMMITTED));
        assertEq(k.commitment, c);
        assertEq(book.callIdAt(ch, 0), id);
        assertEq(book.channel(ch).callCount, 1);
        assertEq(book.callsToday(ch), 1);
    }

    function test_commitRejects() public {
        vm.prank(anyone);
        vm.expectRevert(NotSeller.selector);
        book.commitCall(ch, keccak256("c"), CT);
        vm.startPrank(seller);
        vm.expectRevert(CiphertextSize.selector);
        book.commitCall(ch, keccak256("c"), "");
        vm.expectRevert(CiphertextSize.selector);
        book.commitCall(ch, keccak256("c"), new bytes(2049));
        book.commitCall(ch, keccak256("c"), new bytes(2048));
        vm.expectRevert(BadReveal.selector);
        book.commitCall(ch, bytes32(0), CT);
        vm.stopPrank();
    }

    function test_dailyCapPerUtcDay() public {
        vm.warp((block.timestamp / 1 days + 1) * 1 days); // start of a UTC day
        vm.startPrank(seller);
        for (uint256 i; i < 12; ++i) {
            book.commitCall(ch, keccak256(abi.encode(i)), CT);
        }
        vm.expectRevert(DailyCallLimit.selector);
        book.commitCall(ch, keccak256("x"), CT);
        vm.warp(block.timestamp + 1 days - 1);
        vm.expectRevert(DailyCallLimit.selector);
        book.commitCall(ch, keccak256("x"), CT);
        vm.warp(block.timestamp + 1);
        book.commitCall(ch, keccak256("x"), CT);
        vm.stopPrank();
        assertEq(book.callsToday(ch), 1);
    }

    // ================================================================== resolve

    function test_resolveUp() public {
        uint256 id = _commitAndResolve(ch, ETH, 7200, 3000e8, 3010e8);
        Call memory k = book.call_(id);
        assertEq(uint8(k.status), uint8(CallStatus.RESOLVED));
        assertEq(k.score, 17_160_000);
        assertEq(k.assetId, ETH);
        assertEq(k.probUpBps, 7200);
        assertEq(k.startAnswer, 3000e8);
        assertEq(k.endAnswer, 3010e8);
    }

    function test_resolveDown() public {
        uint256 id = _commitAndResolve(ch, BTC, 7200, 90_000e8, 89_000e8);
        assertEq(book.call_(id).score, 25_000_000 - 7200 * 7200);
    }

    function test_resolveTieIsVoid() public {
        uint256 id = _commitAndResolve(ch, ETH, 6000, 3000e8, 3000e8);
        Call memory k = book.call_(id);
        assertEq(uint8(k.status), uint8(CallStatus.VOID));
        assertEq(k.score, 0);
    }

    function test_resolveIsPermissionlessAndOnce() public {
        bytes32 salt = _salt();
        uint256 id = _commit(ch, ETH, 7200, salt);
        uint256 t0 = block.timestamp;
        uint80 r0 = ethFeed.push(3000e8, t0 + 1);
        uint80 r1 = ethFeed.push(3001e8, t0 + HORIZON);
        vm.warp(t0 + HORIZON);
        vm.prank(anyone);
        book.resolve(id, ETH, 7200, salt, r0, r1);
        vm.expectRevert(NotCommitted.selector);
        book.resolve(id, ETH, 7200, salt, r0, r1);
    }

    function test_resolveTiming() public {
        bytes32 salt = _salt();
        uint256 id = _commit(ch, ETH, 7200, salt);
        uint256 t0 = block.timestamp;
        uint80 r0 = ethFeed.push(3000e8, t0 + 1);
        uint80 r1 = ethFeed.push(3001e8, t0 + HORIZON);
        vm.warp(t0 + HORIZON - 1);
        vm.expectRevert(HorizonNotReached.selector);
        book.resolve(id, ETH, 7200, salt, r0, r1);
        vm.warp(t0 + HORIZON + 7 days + 1);
        vm.expectRevert(ResolveWindowClosed.selector);
        book.resolve(id, ETH, 7200, salt, r0, r1);
        vm.expectRevert(CallNotFound.selector);
        book.resolve(999, ETH, 7200, salt, r0, r1);
    }

    function test_resolveRejectsBadReveal() public {
        bytes32 salt = _salt();
        uint256 id = _commit(ch, ETH, 7200, salt);
        uint256 t0 = block.timestamp;
        uint80 r0 = ethFeed.push(3000e8, t0 + 1);
        uint80 r1 = ethFeed.push(3001e8, t0 + HORIZON);
        vm.warp(t0 + HORIZON);
        vm.expectRevert(BadReveal.selector);
        book.resolve(id, ETH, 7300, salt, r0, r1);
        vm.expectRevert(BadReveal.selector);
        book.resolve(id, BTC, 7200, salt, r0, r1);
        vm.expectRevert(BadReveal.selector);
        book.resolve(id, ETH, 7200, bytes32(0), r0, r1);
    }

    function test_resolveRejectsAssetOutsideChannel() public {
        bytes32 salt = _salt();
        uint256 id = _commit(ch, NVDA, 7200, salt);
        vm.warp(block.timestamp + HORIZON);
        vm.expectRevert(AssetNotInChannel.selector);
        book.resolve(id, NVDA, 7200, salt, 1, 2);
    }

    function test_resolveRejectsBadProbability() public {
        bytes32 salt = _salt();
        uint256 id = _commit(ch, ETH, 99, salt);
        vm.warp(block.timestamp + HORIZON);
        vm.expectRevert(BadProbability.selector);
        book.resolve(id, ETH, 99, salt, 1, 2);
    }

    function test_disabledAssetBlocksOnlyLaterCalls() public {
        bytes32 s1 = _salt();
        uint256 before = _commit(ch, ETH, 7200, s1);
        uint256 t0 = block.timestamp;
        vm.warp(t0 + 1);
        config.setAssetEnabled(ETH, false);
        bytes32 s2 = _salt();
        uint256 later = _commit(ch, ETH, 7200, s2);
        uint80 r0 = ethFeed.push(3000e8, t0 + 2);
        uint80 r1 = ethFeed.push(3001e8, t0 + 1 + HORIZON);
        vm.warp(t0 + 1 + HORIZON);
        book.resolve(before, ETH, 7200, s1, r0, r1);
        assertEq(uint8(book.call_(before).status), uint8(CallStatus.RESOLVED));
        vm.expectRevert(AssetNotInChannel.selector);
        book.resolve(later, ETH, 7200, s2, r0, r1);
    }

    function test_roundProofsMustBeFirstAtOrAfter() public {
        bytes32 salt = _salt();
        uint256 id = _commit(ch, ETH, 7200, salt);
        uint256 t0 = block.timestamp;
        uint80 early = ethFeed.push(2999e8, t0); // same block as the commit: allowed as a start round
        uint80 a = ethFeed.push(3000e8, t0 + 5);
        uint80 b = ethFeed.push(3005e8, t0 + HORIZON - 1);
        uint80 c = ethFeed.push(3010e8, t0 + HORIZON);
        uint80 d = ethFeed.push(3020e8, t0 + HORIZON + 5);
        vm.warp(t0 + HORIZON + 60);

        // start round not the first one at or after the commit
        vm.expectRevert(BadRound.selector);
        book.resolve(id, ETH, 7200, salt, a, c);
        // round before the commit
        vm.expectRevert(BadRound.selector);
        book.resolve(id, ETH, 7200, salt, early - 1, c);
        // end round before the horizon
        vm.expectRevert(BadRound.selector);
        book.resolve(id, ETH, 7200, salt, early, b);
        // end round not the first after the horizon
        vm.expectRevert(BadRound.selector);
        book.resolve(id, ETH, 7200, salt, early, d);
        // same round as start and end
        vm.expectRevert(BadRound.selector);
        book.resolve(id, ETH, 7200, salt, early, early);
        // nonexistent round
        vm.expectRevert();
        book.resolve(id, ETH, 7200, salt, early, d + 10);

        book.resolve(id, ETH, 7200, salt, early, c);
        assertEq(book.call_(id).startAnswer, 2999e8);
        assertEq(book.call_(id).endAnswer, 3010e8);
    }

    function test_roundProofAcrossPhaseBoundary() public {
        bytes32 salt = _salt();
        uint256 id = _commit(ch, ETH, 7200, salt);
        uint256 t0 = block.timestamp;
        uint80 r0 = ethFeed.push(3000e8, t0 + 1);
        uint80 lastOld = ethFeed.push(3002e8, t0 + HORIZON - 10);
        ethFeed.newPhase();
        uint80 firstNew = ethFeed.push(3004e8, t0 + HORIZON + 3);
        assertEq(uint64(firstNew), 1);
        assertEq(uint16(firstNew >> 64), 2);
        vm.warp(t0 + HORIZON + 60);
        // the last round of the previous phase is before the horizon, so the new phase's first round proves the end
        book.resolve(id, ETH, 7200, salt, r0, firstNew);
        assertEq(book.call_(id).endAnswer, 3004e8);
        lastOld;
    }

    function test_phaseBoundaryRejectsWhenPreviousPhaseAlreadyPastTarget() public {
        bytes32 salt = _salt();
        uint256 id = _commit(ch, ETH, 7200, salt);
        uint256 t0 = block.timestamp;
        uint80 r0 = ethFeed.push(3000e8, t0 + 1);
        ethFeed.push(3002e8, t0 + HORIZON + 1);
        ethFeed.newPhase();
        uint80 firstNew = ethFeed.push(3004e8, t0 + HORIZON + 3);
        vm.warp(t0 + HORIZON + 60);
        vm.expectRevert(BadRound.selector);
        book.resolve(id, ETH, 7200, salt, r0, firstNew);
    }

    function test_startLagTooLongIsVoid() public {
        bytes32 salt = _salt();
        uint256 id = _commit(ch, ETH, 7200, salt);
        uint256 t0 = block.timestamp;
        uint80 r0 = ethFeed.push(3000e8, t0 + 2 hours + 1);
        vm.warp(t0 + HORIZON + 60);
        book.resolve(id, ETH, 7200, salt, r0, 0);
        Call memory k = book.call_(id);
        assertEq(uint8(k.status), uint8(CallStatus.VOID));
        assertEq(k.endRoundId, 0);
    }

    function test_stockClosedMarketCallStartsAtNextUpdate() public {
        bytes32[] memory ids = new bytes32[](1);
        ids[0] = NVDA;
        uint64 sc = _createChannel(ids, 1 days, PERIOD, 4, 50, PRICE, FULL_PAY);
        bytes32 salt = _salt();
        uint256 id = _commit(sc, NVDA, 6000, salt);
        uint256 t0 = block.timestamp;
        uint80 r0 = nvdaFeed.push(181e8, t0 + 10 hours); // market reopens ten hours later
        uint80 r1 = nvdaFeed.push(183e8, t0 + 1 days + 5 minutes);
        vm.warp(t0 + 1 days + 1 hours);
        book.resolve(id, NVDA, 6000, salt, r0, r1);
        Call memory k = book.call_(id);
        assertEq(uint8(k.status), uint8(CallStatus.RESOLVED));
        assertEq(k.startAnswer, 181e8);
        assertEq(k.endAnswer, 183e8);
    }

    function test_noPriceBetweenCommitAndHorizonIsVoid() public {
        bytes32[] memory ids = new bytes32[](1);
        ids[0] = NVDA;
        uint64 sc = _createChannel(ids, 1 days, PERIOD, 4, 50, PRICE, FULL_PAY);
        bytes32 salt = _salt();
        uint256 id = _commit(sc, NVDA, 6000, salt);
        uint256 t0 = block.timestamp;
        uint80 r0 = nvdaFeed.push(181e8, t0 + 2 days); // weekend: first price after the horizon
        vm.warp(t0 + 2 days + 1 hours);
        book.resolve(id, NVDA, 6000, salt, r0, 0);
        assertEq(uint8(book.call_(id).status), uint8(CallStatus.VOID));
    }

    // ================================================================== expire

    function test_expireUnrevealed() public {
        bytes32 salt = _salt();
        uint256 id = _commit(ch, ETH, 7200, salt);
        uint256 t0 = block.timestamp;
        ethFeed.push(3000e8, t0 + HORIZON + 1);
        btcFeed.push(90_000e8, t0 + HORIZON + 1);
        vm.warp(t0 + HORIZON + 7 days);
        vm.expectRevert(ResolveWindowOpen.selector);
        book.expire(id);
        vm.warp(t0 + HORIZON + 7 days + 1);
        vm.prank(anyone);
        book.expire(id);
        Call memory k = book.call_(id);
        assertEq(uint8(k.status), uint8(CallStatus.UNREVEALED));
        assertEq(k.score, -75_000_000);
        vm.expectRevert(NotCommitted.selector);
        book.expire(id);
        vm.expectRevert(CallNotFound.selector);
        book.expire(999);
    }

    function test_expireVoidWhenAnAssetHadNoPrice() public {
        uint256 id = _commit(ch, ETH, 7200, _salt());
        uint256 t0 = block.timestamp;
        ethFeed.push(3000e8, t0 + HORIZON + 1);
        // BTC feed never updates after the horizon
        vm.warp(t0 + HORIZON + 7 days + 1);
        book.expire(id);
        assertEq(uint8(book.call_(id).status), uint8(CallStatus.VOID));
    }

    function test_expireVoidWhenFeedReverts() public {
        uint256 id = _commit(ch, ETH, 7200, _salt());
        uint256 t0 = block.timestamp;
        ethFeed.push(3000e8, t0 + HORIZON + 1);
        btcFeed.push(90_000e8, t0 + HORIZON + 1);
        btcFeed.setBroken(true);
        vm.warp(t0 + HORIZON + 7 days + 1);
        book.expire(id);
        assertEq(uint8(book.call_(id).status), uint8(CallStatus.VOID));
    }

    // ================================================================== round proof edge cases

    function test_roundIdZeroIsRejected() public {
        bytes32 salt = _salt();
        uint256 id = _commit(ch, ETH, 7200, salt);
        vm.warp(block.timestamp + HORIZON);
        vm.expectRevert(BadRound.selector);
        book.resolve(id, ETH, 7200, salt, uint80(1) << 64, 2);
    }

    function test_firstRoundEverHasNoPredecessor() public {
        bytes32 asset = keccak256("SOL/USD");
        MockAggregatorProxy f = new MockAggregatorProxy(8, "SOL / USD");
        uint80 r0 = f.push(150e8, block.timestamp + 5); // the feed's very first round lands after the commit
        config.setAsset(asset, Asset(address(f), address(0), AssetClass.CRYPTO, 2 hours, true));
        bytes32[] memory ids = new bytes32[](1);
        ids[0] = asset;
        uint64 c2 = _createChannel(ids, HORIZON, PERIOD, 12, 50, PRICE, FULL_PAY);
        bytes32 salt = _salt();
        uint256 id = _commit(c2, asset, 7200, salt);
        uint80 r1 = f.push(151e8, block.timestamp + HORIZON);
        vm.warp(block.timestamp + HORIZON);
        book.resolve(id, asset, 7200, salt, r0, r1);
        assertEq(uint8(book.call_(id).status), uint8(CallStatus.RESOLVED));
    }

    function test_phaseBoundaryWithMissingOrEmptyPreviousPhase() public {
        bytes32 salt = _salt();
        uint256 id = _commit(ch, ETH, 7200, salt);
        uint256 t0 = block.timestamp;
        uint80 r0 = ethFeed.push(3000e8, t0 + 1);
        ethFeed.newPhase(); // phase 2 stays empty
        ethFeed.newPhase();
        uint80 first3 = ethFeed.push(3004e8, t0 + HORIZON + 3);
        vm.warp(t0 + HORIZON + 60);
        bytes32 s2 = _salt();
        uint256 id2 = _commit(ch, ETH, 7200, s2);
        book.resolve(id, ETH, 7200, salt, r0, first3);
        assertEq(uint8(book.call_(id).status), uint8(CallStatus.RESOLVED));

        uint256 t1 = block.timestamp;
        ethFeed.newPhase();
        uint80 first4 = ethFeed.push(3005e8, t1 + 1);
        ethFeed.clearPhase(3);
        uint80 end4 = ethFeed.push(3006e8, t1 + HORIZON);
        vm.warp(t1 + HORIZON);
        book.resolve(id2, ETH, 7200, s2, first4, end4);
        assertEq(uint8(book.call_(id2).status), uint8(CallStatus.RESOLVED));
    }

    function test_constructorRejectsZero() public {
        vm.expectRevert(ZeroAddress.selector);
        new CallBook(IChronosealConfig(address(0)));
    }

    // ================================================================== fuzz

    function testFuzz_resolvedScoreMatchesFormula(uint16 p, int128 startPx, int128 endPx) public {
        p = uint16(bound(p, 100, 9900));
        startPx = int128(bound(startPx, 1, 1e30));
        endPx = int128(bound(endPx, 1, 1e30));
        uint256 id = _commitAndResolve(ch, ETH, p, startPx, endPx);
        Call memory k = book.call_(id);
        if (startPx == endPx) {
            assertEq(uint8(k.status), uint8(CallStatus.VOID));
        } else {
            int256 o = endPx > startPx ? int256(10_000) : int256(0);
            int256 d = int256(uint256(p)) - o;
            assertEq(int256(k.score), 25_000_000 - d * d);
        }
    }
}
