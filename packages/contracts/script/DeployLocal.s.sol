// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {ChronosealConfig} from "../src/ChronosealConfig.sol";
import {CallBook} from "../src/CallBook.sol";
import {SubscriptionEscrow} from "../src/SubscriptionEscrow.sol";
import {Asset, AssetClass} from "../src/Types.sol";
import {IChronosealConfig} from "../src/interfaces/IChronosealConfig.sol";
import {MockAggregatorProxy} from "../test/mocks/MockAggregator.sol";
import {MockUSDG} from "../test/mocks/MockUSDG.sol";

/// @notice Local and CI deployment on Anvil with mock feeds and a mock USDG. Never used for mainnet.
/// LOCAL_DEPLOYMENT_OUT=<path> forge script script/DeployLocal.s.sol --rpc-url http://127.0.0.1:8545 --broadcast
contract DeployLocal is Script {
    function run() external {
        address[] memory funded = vm.envAddress("LOCAL_FUNDED", ",");
        address treasury = vm.envAddress("LOCAL_TREASURY");

        vm.startBroadcast();
        MockUSDG usdg = new MockUSDG();
        MockAggregatorProxy eth = new MockAggregatorProxy(8, "ETH / USD");
        MockAggregatorProxy btc = new MockAggregatorProxy(8, "BTC / USD");
        MockAggregatorProxy nvda = new MockAggregatorProxy(8, "NVDA / USD");
        eth.push(3000e8, block.timestamp);
        btc.push(90_000e8, block.timestamp);
        nvda.push(180e8, block.timestamp);

        ChronosealConfig config = new ChronosealConfig(address(usdg), treasury, msg.sender);
        config.setAsset(keccak256("ETH/USD"), Asset(address(eth), address(0), AssetClass.CRYPTO, 2 hours, true));
        config.setAsset(keccak256("BTC/USD"), Asset(address(btc), address(0), AssetClass.CRYPTO, 2 hours, true));
        config.setAsset(keccak256("NVDA"), Asset(address(nvda), address(0), AssetClass.STOCK, 4 days, true));
        CallBook book = new CallBook(IChronosealConfig(address(config)));
        SubscriptionEscrow escrow = new SubscriptionEscrow(IChronosealConfig(address(config)), book);
        book.setEscrow(address(escrow));
        for (uint256 i; i < funded.length; ++i) {
            usdg.mint(funded[i], 1_000_000e6);
        }
        vm.stopBroadcast();

        string memory o = "local";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeAddress(o, "config", address(config));
        vm.serializeAddress(o, "callBook", address(book));
        vm.serializeAddress(o, "escrow", address(escrow));
        vm.serializeAddress(o, "timelock", msg.sender);
        vm.serializeAddress(o, "safe", msg.sender);
        vm.serializeAddress(o, "usdg", address(usdg));
        vm.serializeAddress(o, "feedEth", address(eth));
        vm.serializeAddress(o, "feedBtc", address(btc));
        vm.serializeAddress(o, "feedNvda", address(nvda));
        vm.serializeString(o, "commit", "");
        string memory out = vm.serializeUint(o, "deploymentBlock", 1);
        vm.writeJson(out, vm.envString("LOCAL_DEPLOYMENT_OUT"));
    }
}
