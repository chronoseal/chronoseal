// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {ChronosealConfig} from "../src/ChronosealConfig.sol";
import {CallBook} from "../src/CallBook.sol";
import {SubscriptionEscrow} from "../src/SubscriptionEscrow.sol";
import {Asset, AssetClass} from "../src/Types.sol";
import {IChronosealConfig} from "../src/interfaces/IChronosealConfig.sol";

/// @notice Mainnet deployment:
/// forge script script/Deploy.s.sol --rpc-url $DEPLOY_RPC_URL --ledger --broadcast
/// Ownership of ChronosealConfig is handed to the timelock with Ownable2Step; launch waits until the
/// timelock accepts it through a Safe-proposed, timelocked transaction.
contract Deploy is Script {
    uint256 internal constant CHAIN_ID = 4663;

    struct Params {
        address usdg;
        address safe;
        address treasury;
        uint256 timelockDelay;
    }

    struct AssetEntry {
        string symbol;
        address feed;
        address token;
        AssetClass class_;
        uint32 maxStartLag;
    }

    struct Deployed {
        address timelock;
        address config;
        address callBook;
        address escrow;
    }

    function run() external returns (Deployed memory d) {
        require(block.chainid == CHAIN_ID, "Deploy: chain id must be 4663");
        Params memory p = Params({
            usdg: vm.envAddress("USDG_ADDRESS"),
            safe: vm.envAddress("SAFE_ADDRESS"),
            treasury: vm.envAddress("TREASURY_ADDRESS"),
            timelockDelay: vm.envUint("TIMELOCK_DELAY_SECONDS")
        });
        AssetEntry[] memory assets = loadAssets(vm.readFile("config/assets.4663.json"));

        vm.startBroadcast();
        d = deploy(p, assets, msg.sender);
        vm.stopBroadcast();

        _writeDeployment(d, p);
    }

    /// @notice Deploys and wires every contract. `deployer` temporarily owns the config to seed assets.
    function deploy(Params memory p, AssetEntry[] memory assets, address deployer) public returns (Deployed memory d) {
        require(assets.length > 0, "Deploy: asset list is empty");
        require(p.timelockDelay == 48 hours, "Deploy: timelock delay must be 48 hours");
        require(p.safe != address(0) && p.treasury != address(0) && p.usdg != address(0), "Deploy: zero address");

        address[] memory roles = new address[](1);
        roles[0] = p.safe;
        TimelockController timelock = new TimelockController(p.timelockDelay, roles, roles, address(0));

        ChronosealConfig config = new ChronosealConfig(p.usdg, p.treasury, deployer);
        for (uint256 i; i < assets.length; ++i) {
            AssetEntry memory a = assets[i];
            config.setAsset(keccak256(bytes(a.symbol)), Asset(a.feed, a.token, a.class_, a.maxStartLag, true));
        }
        config.transferOwnership(address(timelock));

        CallBook book = new CallBook(IChronosealConfig(address(config)));
        SubscriptionEscrow escrow = new SubscriptionEscrow(IChronosealConfig(address(config)), book);
        book.setEscrow(address(escrow));

        d = Deployed(address(timelock), address(config), address(book), address(escrow));
    }

    function loadAssets(string memory json) public view returns (AssetEntry[] memory list) {
        uint256 n;
        while (vm.keyExistsJson(json, string.concat(".assets[", vm.toString(n), "]"))) n++;
        list = new AssetEntry[](n);
        for (uint256 i; i < n; ++i) {
            string memory k = string.concat(".assets[", vm.toString(i), "].");
            string memory cls = vm.parseJsonString(json, string.concat(k, "class"));
            bytes32 h = keccak256(bytes(cls));
            require(h == keccak256("CRYPTO") || h == keccak256("STOCK"), "Deploy: class must be CRYPTO or STOCK");
            list[i] = AssetEntry({
                symbol: vm.parseJsonString(json, string.concat(k, "symbol")),
                feed: vm.parseJsonAddress(json, string.concat(k, "feed")),
                token: vm.parseJsonAddress(json, string.concat(k, "contract")),
                class_: h == keccak256("CRYPTO") ? AssetClass.CRYPTO : AssetClass.STOCK,
                maxStartLag: uint32(vm.parseJsonUint(json, string.concat(k, "maxStartLag")))
            });
        }
    }

    function _writeDeployment(Deployed memory d, Params memory p) internal {
        string memory o = "deployment";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeAddress(o, "config", d.config);
        vm.serializeAddress(o, "callBook", d.callBook);
        vm.serializeAddress(o, "escrow", d.escrow);
        vm.serializeAddress(o, "timelock", d.timelock);
        vm.serializeAddress(o, "safe", p.safe);
        vm.serializeAddress(o, "usdg", p.usdg);
        vm.serializeUint(o, "deploymentBlock", block.number);
        vm.serializeString(o, "commit", vm.envOr("GIT_COMMIT", string("")));
        vm.serializeBytes32(o, "configCodehash", d.config.codehash);
        vm.serializeBytes32(o, "callBookCodehash", d.callBook.codehash);
        string memory out = vm.serializeBytes32(o, "escrowCodehash", d.escrow.codehash);
        vm.createDir("../../deployments", true);
        vm.writeJson(out, "../../deployments/4663.json");
    }
}
