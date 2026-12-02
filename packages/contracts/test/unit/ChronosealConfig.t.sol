// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Base} from "../Base.t.sol";
import {ChronosealConfig} from "../../src/ChronosealConfig.sol";
import {Asset, AssetClass} from "../../src/Types.sol";
import {MockAggregatorProxy, StaleAggregator} from "../mocks/MockAggregator.sol";
import "../../src/Errors.sol";

contract ChronosealConfigTest is Base {
    function test_defaults() public view {
        assertEq(config.protocolFeeBps(), 1000);
        assertEq(config.resolveWindow(), 7 days);
        assertEq(config.minCallsPerPeriod(), 20);
        assertEq(config.treasury(), treasury);
        assertEq(config.usdg(), address(usdg));
        assertEq(config.usdgDecimals(), 6);
        assertEq(config.assetCount(), 3);
        assertEq(config.assetIdAt(0), ETH);
    }

    function test_horizonsAndPeriodsAreFixed() public view {
        assertTrue(config.isAllowedHorizon(3600));
        assertTrue(config.isAllowedHorizon(14_400));
        assertTrue(config.isAllowedHorizon(86_400));
        assertTrue(config.isAllowedHorizon(604_800));
        assertFalse(config.isAllowedHorizon(7200));
        assertTrue(config.isAllowedPeriod(604_800));
        assertTrue(config.isAllowedPeriod(2_592_000));
        assertFalse(config.isAllowedPeriod(86_400));
    }

    function test_paramBounds() public {
        config.setProtocolFeeBps(2000);
        vm.expectRevert(ParamOutOfBounds.selector);
        config.setProtocolFeeBps(2001);
        config.setResolveWindow(2 days);
        config.setResolveWindow(14 days);
        vm.expectRevert(ParamOutOfBounds.selector);
        config.setResolveWindow(2 days - 1);
        vm.expectRevert(ParamOutOfBounds.selector);
        config.setResolveWindow(14 days + 1);
        config.setMinCallsPerPeriod(5);
        config.setMinCallsPerPeriod(200);
        vm.expectRevert(ParamOutOfBounds.selector);
        config.setMinCallsPerPeriod(4);
        vm.expectRevert(ParamOutOfBounds.selector);
        config.setMinCallsPerPeriod(201);
        vm.expectRevert(ZeroAddress.selector);
        config.setTreasury(address(0));
        config.setTreasury(anyone);
        assertEq(config.treasury(), anyone);
    }

    function test_setAssetRejectsNeverUpdatedFeed() public {
        StaleAggregator stale = new StaleAggregator();
        vm.expectRevert(InvalidAsset.selector);
        config.setAsset(keccak256("X"), Asset(address(stale), address(0), AssetClass.CRYPTO, 1 hours, true));
    }

    function test_onlyOwner() public {
        vm.startPrank(anyone);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, anyone));
        config.setProtocolFeeBps(0);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, anyone));
        config.setTreasury(anyone);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, anyone));
        config.setAssetEnabled(ETH, false);
        vm.stopPrank();
    }

    function test_twoStepOwnership() public {
        config.transferOwnership(anyone);
        assertEq(config.owner(), address(this));
        vm.prank(anyone);
        config.acceptOwnership();
        assertEq(config.owner(), anyone);
    }

    function test_setAssetValidatesFeed() public {
        MockAggregatorProxy empty = new MockAggregatorProxy(8, "EMPTY");
        vm.expectRevert();
        config.setAsset(keccak256("X"), Asset(address(empty), address(0), AssetClass.CRYPTO, 1 hours, true));
        MockAggregatorProxy zeroDec = new MockAggregatorProxy(0, "ZERO");
        zeroDec.push(1, block.timestamp);
        vm.expectRevert(InvalidAsset.selector);
        config.setAsset(keccak256("X"), Asset(address(zeroDec), address(0), AssetClass.CRYPTO, 1 hours, true));
        vm.expectRevert(InvalidAsset.selector);
        config.setAsset(keccak256("X"), Asset(address(0), address(0), AssetClass.CRYPTO, 1 hours, true));
        vm.expectRevert(InvalidAsset.selector);
        config.setAsset(keccak256("X"), Asset(address(ethFeed), address(0), AssetClass.CRYPTO, 0, true));
        vm.expectRevert(InvalidAsset.selector);
        config.setAsset(bytes32(0), Asset(address(ethFeed), address(0), AssetClass.CRYPTO, 1 hours, true));
    }

    function test_updatingAssetDoesNotDuplicate() public {
        config.setAsset(ETH, Asset(address(ethFeed), address(0xE7), AssetClass.CRYPTO, 3 hours, true));
        assertEq(config.assetCount(), 3);
        assertEq(config.asset(ETH).maxStartLag, 3 hours);
    }

    function test_disableRecordsTime() public {
        vm.expectRevert(UnknownAsset.selector);
        config.setAssetEnabled(keccak256("nope"), false);
        config.setAssetEnabled(ETH, false);
        assertEq(config.assetDisabledAt(ETH), block.timestamp);
        assertFalse(config.asset(ETH).enabled);
        vm.warp(block.timestamp + 100);
        config.setAssetEnabled(ETH, false);
        assertEq(config.assetDisabledAt(ETH), block.timestamp - 100, "first disable time kept");
        config.setAssetEnabled(ETH, true);
        assertEq(config.assetDisabledAt(ETH), 0);
    }

    function test_constructorRejectsZero() public {
        vm.expectRevert(ZeroAddress.selector);
        new ChronosealConfig(address(usdg), address(0), address(this));
    }
}
