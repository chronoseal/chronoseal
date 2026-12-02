// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Asset, AssetClass} from "../Types.sol";

interface IChronosealConfig {
    event AssetSet(
        bytes32 indexed assetId, address feed, address token, AssetClass class_, uint32 maxStartLag, bool enabled
    );
    event AssetEnabledSet(bytes32 indexed assetId, bool enabled, uint40 disabledAt);
    event ParamSet(bytes32 indexed key, uint256 value);
    event TreasurySet(address treasury);

    function asset(bytes32 assetId) external view returns (Asset memory);
    function assetDisabledAt(bytes32 assetId) external view returns (uint40);
    function assetCount() external view returns (uint256);
    function assetIdAt(uint256 index) external view returns (bytes32);
    function isAllowedHorizon(uint32 horizon) external pure returns (bool);
    function isAllowedPeriod(uint32 periodLength) external pure returns (bool);
    function protocolFeeBps() external view returns (uint16);
    function treasury() external view returns (address);
    function resolveWindow() external view returns (uint32);
    function minCallsPerPeriod() external view returns (uint32);
    function usdg() external view returns (address);
    function usdgDecimals() external view returns (uint8);

    function setAsset(bytes32 assetId, Asset calldata a) external;
    function setAssetEnabled(bytes32 assetId, bool enabled) external;
    function setProtocolFeeBps(uint16 bps) external;
    function setTreasury(address t) external;
    function setResolveWindow(uint32 s) external;
    function setMinCallsPerPeriod(uint32 n) external;
}
