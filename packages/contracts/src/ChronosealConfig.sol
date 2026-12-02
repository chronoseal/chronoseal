// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Asset} from "./Types.sol";
import {IChronosealConfig} from "./interfaces/IChronosealConfig.sol";
import {IAggregatorV3} from "./interfaces/IAggregator.sol";
import {InvalidAsset, UnknownAsset, ParamOutOfBounds, ZeroAddress} from "./Errors.sol";

/// @title ChronosealConfig
/// @notice Global parameters and the asset registry. Owned by a 48-hour TimelockController.
/// Every parameter has a hard-coded bound; horizons and periods are constants.
contract ChronosealConfig is IChronosealConfig, Ownable2Step {
    uint16 public constant PROTOCOL_FEE_BPS_MAX = 2000;
    uint32 public constant RESOLVE_WINDOW_MIN = 2 days;
    uint32 public constant RESOLVE_WINDOW_MAX = 14 days;
    uint32 public constant MIN_CALLS_MIN = 5;
    uint32 public constant MIN_CALLS_MAX = 200;

    bytes32 public constant KEY_PROTOCOL_FEE_BPS = keccak256("protocolFeeBps");
    bytes32 public constant KEY_RESOLVE_WINDOW = keccak256("resolveWindow");
    bytes32 public constant KEY_MIN_CALLS = keccak256("minCallsPerPeriod");

    address public immutable usdg;
    uint8 public immutable usdgDecimals;

    uint16 public protocolFeeBps = 1000;
    uint32 public resolveWindow = 7 days;
    uint32 public minCallsPerPeriod = 20;
    address public treasury;

    mapping(bytes32 => Asset) private _assets;
    mapping(bytes32 => uint40) private _disabledAt;
    bytes32[] private _assetIds;

    constructor(address usdg_, address treasury_, address owner_) Ownable(owner_) {
        if (usdg_ == address(0) || treasury_ == address(0)) revert ZeroAddress();
        usdg = usdg_;
        usdgDecimals = IERC20Metadata(usdg_).decimals();
        treasury = treasury_;
        emit TreasurySet(treasury_);
    }

    // ------------------------------------------------------------------ views

    function asset(bytes32 assetId) external view returns (Asset memory) {
        return _assets[assetId];
    }

    function assetDisabledAt(bytes32 assetId) external view returns (uint40) {
        return _disabledAt[assetId];
    }

    function assetCount() external view returns (uint256) {
        return _assetIds.length;
    }

    function assetIdAt(uint256 index) external view returns (bytes32) {
        return _assetIds[index];
    }

    function isAllowedHorizon(uint32 horizon) external pure returns (bool) {
        return horizon == 1 hours || horizon == 4 hours || horizon == 24 hours || horizon == 7 days;
    }

    function isAllowedPeriod(uint32 periodLength) external pure returns (bool) {
        return periodLength == 7 days || periodLength == 30 days;
    }

    // ------------------------------------------------------------------ owner

    /// @notice Registers or updates an asset. The feed must answer decimals() and latestRoundData().
    function setAsset(bytes32 assetId, Asset calldata a) external onlyOwner {
        if (assetId == bytes32(0) || a.feed == address(0) || a.maxStartLag == 0) revert InvalidAsset();
        if (IAggregatorV3(a.feed).decimals() == 0) revert InvalidAsset();
        // slither-disable-next-line unused-return
        (,,, uint256 updatedAt,) = IAggregatorV3(a.feed).latestRoundData();
        if (updatedAt == 0) revert InvalidAsset();

        if (_assets[assetId].feed == address(0)) _assetIds.push(assetId);
        _assets[assetId] = a;
        _applyEnabled(assetId, a.enabled);
        emit AssetSet(assetId, a.feed, a.token, a.class_, a.maxStartLag, a.enabled);
    }

    /// @notice Disabling blocks new channels from using the asset and blocks scoring of calls
    /// committed at or after the disable time. Calls committed before remain scorable.
    function setAssetEnabled(bytes32 assetId, bool enabled) external onlyOwner {
        if (_assets[assetId].feed == address(0)) revert UnknownAsset();
        _assets[assetId].enabled = enabled;
        _applyEnabled(assetId, enabled);
    }

    function setProtocolFeeBps(uint16 bps) external onlyOwner {
        if (bps > PROTOCOL_FEE_BPS_MAX) revert ParamOutOfBounds();
        protocolFeeBps = bps;
        emit ParamSet(KEY_PROTOCOL_FEE_BPS, bps);
    }

    function setTreasury(address t) external onlyOwner {
        if (t == address(0)) revert ZeroAddress();
        treasury = t;
        emit TreasurySet(t);
    }

    function setResolveWindow(uint32 s) external onlyOwner {
        if (s < RESOLVE_WINDOW_MIN || s > RESOLVE_WINDOW_MAX) revert ParamOutOfBounds();
        resolveWindow = s;
        emit ParamSet(KEY_RESOLVE_WINDOW, s);
    }

    function setMinCallsPerPeriod(uint32 n) external onlyOwner {
        if (n < MIN_CALLS_MIN || n > MIN_CALLS_MAX) revert ParamOutOfBounds();
        minCallsPerPeriod = n;
        emit ParamSet(KEY_MIN_CALLS, n);
    }

    // ------------------------------------------------------------------ internal

    function _applyEnabled(bytes32 assetId, bool enabled) private {
        uint40 disabledAt = _disabledAt[assetId];
        if (enabled) {
            disabledAt = 0;
        } else if (disabledAt == 0) {
            disabledAt = uint40(block.timestamp);
        }
        _disabledAt[assetId] = disabledAt;
        emit AssetEnabledSet(assetId, enabled, disabledAt);
    }
}
