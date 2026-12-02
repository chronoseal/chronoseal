// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ChronosealConfig} from "../src/ChronosealConfig.sol";
import {CallBook} from "../src/CallBook.sol";
import {SubscriptionEscrow} from "../src/SubscriptionEscrow.sol";
import {Asset, AssetClass, Call, CallStatus, Channel} from "../src/Types.sol";
import {IChronosealConfig} from "../src/interfaces/IChronosealConfig.sol";
import {MockAggregatorProxy} from "./mocks/MockAggregator.sol";
import {MockUSDG} from "./mocks/MockUSDG.sol";

abstract contract Base is Test {
    ChronosealConfig internal config;
    CallBook internal book;
    SubscriptionEscrow internal escrow;
    MockUSDG internal usdg;
    MockAggregatorProxy internal ethFeed;
    MockAggregatorProxy internal btcFeed;
    MockAggregatorProxy internal nvdaFeed;

    address internal treasury = makeAddr("treasury");
    address internal seller = makeAddr("seller");
    address internal buyer = makeAddr("buyer");
    address internal buyer2 = makeAddr("buyer2");
    address internal anyone = makeAddr("anyone");

    bytes32 internal constant ETH = keccak256("ETH/USD");
    bytes32 internal constant BTC = keccak256("BTC/USD");
    bytes32 internal constant NVDA = keccak256("NVDA");

    uint128 internal constant PRICE = 25e6;
    uint32 internal constant HORIZON = 4 hours;
    uint32 internal constant PERIOD = 7 days;
    uint32 internal constant FULL_PAY = 2_000_000;
    bytes32 internal constant KEY = bytes32(uint256(0xabc));
    bytes internal constant CT = hex"746c6f636b";

    uint256 internal saltNonce;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        usdg = new MockUSDG();
        config = new ChronosealConfig(address(usdg), treasury, address(this));
        ethFeed = new MockAggregatorProxy(8, "ETH / USD");
        btcFeed = new MockAggregatorProxy(8, "BTC / USD");
        nvdaFeed = new MockAggregatorProxy(8, "NVDA / USD");
        ethFeed.push(3000e8, block.timestamp - 60);
        btcFeed.push(90_000e8, block.timestamp - 60);
        nvdaFeed.push(180e8, block.timestamp - 60);
        config.setAsset(ETH, Asset(address(ethFeed), address(0xE7), AssetClass.CRYPTO, 2 hours, true));
        config.setAsset(BTC, Asset(address(btcFeed), address(0xB7), AssetClass.CRYPTO, 2 hours, true));
        config.setAsset(NVDA, Asset(address(nvdaFeed), address(0x4E), AssetClass.STOCK, 4 days, true));

        book = new CallBook(IChronosealConfig(address(config)));
        escrow = new SubscriptionEscrow(IChronosealConfig(address(config)), book);
        book.setEscrow(address(escrow));

        usdg.mint(buyer, 1_000_000e6);
        usdg.mint(buyer2, 1_000_000e6);
    }

    // ------------------------------------------------------------------ helpers

    function _sortedAssets() internal pure returns (bytes32[] memory ids) {
        ids = new bytes32[](2);
        (ids[0], ids[1]) = ETH < BTC ? (ETH, BTC) : (BTC, ETH);
    }

    function _createChannel() internal returns (uint64) {
        return _createChannel(_sortedAssets(), HORIZON, PERIOD, 12, 50, PRICE, FULL_PAY);
    }

    function _createChannel(
        bytes32[] memory ids,
        uint32 horizon,
        uint32 period,
        uint32 perDay,
        uint32 maxSubs,
        uint128 price,
        uint32 fullPay
    ) internal returns (uint64 id) {
        vm.prank(seller);
        id = book.createChannel(
            ids, horizon, period, perDay, maxSubs, price, fullPay, "https://assets.example/m.json", keccak256("m")
        );
    }

    function _salt() internal returns (bytes32) {
        return keccak256(abi.encode("salt", ++saltNonce));
    }

    function _commit(uint64 channelId, bytes32 assetId, uint16 p, bytes32 salt) internal returns (uint256 callId) {
        bytes32 c = book.commitmentOf(channelId, assetId, p, salt);
        vm.prank(seller);
        callId = book.commitCall(channelId, c, CT);
    }

    function _feed(bytes32 assetId) internal view returns (MockAggregatorProxy) {
        if (assetId == ETH) return ethFeed;
        if (assetId == BTC) return btcFeed;
        return nvdaFeed;
    }

    /// @dev Commits a call, publishes a start round 10s later and an end round 10s after the horizon,
    /// warps past the horizon and resolves it.
    function _commitAndResolve(uint64 channelId, bytes32 assetId, uint16 p, int256 startPx, int256 endPx)
        internal
        returns (uint256 callId)
    {
        bytes32 salt = _salt();
        callId = _commit(channelId, assetId, p, salt);
        Call memory k = book.call_(callId);
        Channel memory c = book.channel(channelId);
        MockAggregatorProxy f = _feed(assetId);
        uint80 r0 = f.push(startPx, k.committedAt + 10);
        uint80 r1 = f.push(endPx, k.committedAt + c.horizon + 10);
        vm.warp(k.committedAt + c.horizon + 20);
        book.resolve(callId, assetId, p, salt, r0, r1);
    }

    function _subscribe(address who, uint64 channelId) internal returns (uint256 subId) {
        vm.startPrank(who);
        usdg.approve(address(escrow), PRICE);
        subId = escrow.subscribe(channelId, KEY, PRICE);
        vm.stopPrank();
    }
}
