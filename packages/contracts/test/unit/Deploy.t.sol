// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {Deploy} from "../../script/Deploy.s.sol";
import {ChronosealConfig} from "../../src/ChronosealConfig.sol";
import {CallBook} from "../../src/CallBook.sol";
import {SubscriptionEscrow} from "../../src/SubscriptionEscrow.sol";
import {AssetClass} from "../../src/Types.sol";
import {MockAggregatorProxy} from "../mocks/MockAggregator.sol";
import {MockUSDG} from "../mocks/MockUSDG.sol";

contract DeployTest is Test {
    Deploy internal script;
    MockUSDG internal usdg;
    address internal safe = makeAddr("safe");
    address internal treasury = makeAddr("treasury");

    function setUp() public {
        vm.warp(1_800_000_000);
        script = new Deploy();
        usdg = new MockUSDG();
    }

    function _assets() internal returns (Deploy.AssetEntry[] memory a) {
        MockAggregatorProxy f = new MockAggregatorProxy(8, "ETH / USD");
        f.push(3000e8, block.timestamp);
        a = new Deploy.AssetEntry[](1);
        a[0] = Deploy.AssetEntry("ETH/USD", address(f), address(0xE7), AssetClass.CRYPTO, 7200);
    }

    function test_deployWiresEverything() public {
        Deploy.Deployed memory d =
            script.deploy(Deploy.Params(address(usdg), safe, treasury, 48 hours), _assets(), address(script));
        ChronosealConfig config = ChronosealConfig(d.config);
        assertEq(config.pendingOwner(), d.timelock);
        assertEq(config.owner(), address(script));
        assertTrue(config.asset(keccak256("ETH/USD")).enabled);
        assertEq(CallBook(d.callBook).escrow(), d.escrow);
        assertEq(address(SubscriptionEscrow(d.escrow).callBook()), d.callBook);
        TimelockController tl = TimelockController(payable(d.timelock));
        assertEq(tl.getMinDelay(), 48 hours);
        assertTrue(tl.hasRole(tl.PROPOSER_ROLE(), safe));
        assertTrue(tl.hasRole(tl.EXECUTOR_ROLE(), safe));
        assertFalse(tl.hasRole(tl.DEFAULT_ADMIN_ROLE(), address(script)));
    }

    function test_refusesEmptyAssetList() public {
        vm.expectRevert(bytes("Deploy: asset list is empty"));
        script.deploy(Deploy.Params(address(usdg), safe, treasury, 48 hours), new Deploy.AssetEntry[](0), address(this));
    }

    function test_refusesWrongDelay() public {
        Deploy.AssetEntry[] memory a = _assets();
        vm.expectRevert(bytes("Deploy: timelock delay must be 48 hours"));
        script.deploy(Deploy.Params(address(usdg), safe, treasury, 1 hours), a, address(this));
    }

    function test_committedAssetListIsWellFormed() public view {
        Deploy.AssetEntry[] memory a = script.loadAssets(vm.readFile("config/assets.4663.json"));
        assertGt(a.length, 0);
        for (uint256 i; i < a.length; ++i) {
            assertTrue(a[i].feed != address(0), a[i].symbol);
            assertGt(bytes(a[i].symbol).length, 0);
            if (a[i].class_ == AssetClass.STOCK) {
                assertTrue(a[i].token != address(0), a[i].symbol);
                assertEq(a[i].maxStartLag, 345_600, a[i].symbol);
            } else {
                assertEq(a[i].maxStartLag, 172_800, a[i].symbol);
            }
            for (uint256 j; j < i; ++j) {
                assertTrue(keccak256(bytes(a[i].symbol)) != keccak256(bytes(a[j].symbol)), a[i].symbol);
                assertTrue(a[i].feed != a[j].feed, a[i].symbol);
            }
        }
    }

    function test_loadAssetsParsesEntries() public view {
        string memory json =
            '{"assets":[{"symbol":"NVDA","feed":"0x0000000000000000000000000000000000000001","contract":"0x0000000000000000000000000000000000000002","class":"STOCK","maxStartLag":345600}]}';
        Deploy.AssetEntry[] memory a = script.loadAssets(json);
        assertEq(a.length, 1);
        assertEq(a[0].symbol, "NVDA");
        assertEq(uint8(a[0].class_), uint8(AssetClass.STOCK));
        assertEq(a[0].maxStartLag, 345_600);
    }
}
