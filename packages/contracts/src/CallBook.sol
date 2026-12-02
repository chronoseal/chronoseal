// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Asset, Call, CallStatus, Channel} from "./Types.sol";
import {IChronosealConfig} from "./interfaces/IChronosealConfig.sol";
import {IAggregatorProxy, IAggregatorRound} from "./interfaces/IAggregator.sol";
import {Scoring} from "./libraries/Scoring.sol";
import {Commitment} from "./libraries/Commitment.sol";
import "./Errors.sol";

/// @title CallBook
/// @notice Channels, call commitments, resolution against Chainlink rounds, and scoring. Holds no funds.
/// Immutable: there is no admin path to alter channels, calls or scores.
contract CallBook {
    uint256 public constant MAX_ASSETS = 20;
    uint256 public constant MAX_CIPHERTEXT = 2048;
    uint256 public constant MAX_METADATA_URI = 512;

    IChronosealConfig public immutable config;
    address public immutable deployer;
    address public escrow;

    uint64 public channelCount;
    uint256 public callCount;

    struct DayBucket {
        uint64 dayIndex;
        uint32 count;
    }

    mapping(uint64 => Channel) private _channels;
    mapping(uint64 => bytes32[]) private _channelAssets;
    mapping(uint64 => DayBucket) private _dayBuckets;
    mapping(uint256 => Call) private _calls;
    mapping(uint64 => mapping(uint64 => uint256)) private _callIdAt;

    event EscrowSet(address escrow);
    event ChannelCreated(
        uint64 indexed channelId,
        address indexed seller,
        bytes32[] assetIds,
        uint32 horizon,
        uint32 periodLength,
        uint32 maxCallsPerDay,
        uint32 maxSubscribers,
        uint128 pricePerPeriod,
        uint32 fullPaySkill,
        string metadataURI,
        bytes32 metadataHash
    );
    event ChannelPriceSet(uint64 indexed channelId, uint128 price);
    event ChannelAcceptingSet(uint64 indexed channelId, bool accepting);
    event ChannelMetadataSet(uint64 indexed channelId, string uri, bytes32 hash);
    event ChannelRetired(uint64 indexed channelId);
    event ChannelSubscribersChanged(uint64 indexed channelId, uint32 activeSubscribers);
    event CallCommitted(
        uint256 indexed callId,
        uint64 indexed channelId,
        uint64 seq,
        address indexed seller,
        bytes32 commitment,
        bytes tlockCiphertext
    );
    event CallResolved(
        uint256 indexed callId,
        uint64 indexed channelId,
        bytes32 assetId,
        uint16 probUpBps,
        bytes32 salt,
        uint80 startRoundId,
        uint80 endRoundId,
        int256 startAnswer,
        int256 endAnswer,
        CallStatus status,
        int64 score
    );
    event CallExpired(uint256 indexed callId, uint64 indexed channelId, CallStatus status, int64 score);

    constructor(IChronosealConfig config_) {
        if (address(config_) == address(0)) revert ZeroAddress();
        config = config_;
        deployer = msg.sender;
    }

    /// @notice One-time wiring of the escrow that may call the seat hooks. Locked after the first call.
    function setEscrow(address escrow_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (escrow != address(0)) revert EscrowAlreadySet();
        if (escrow_ == address(0)) revert ZeroAddress();
        escrow = escrow_;
        emit EscrowSet(escrow_);
    }

    // ================================================================== channels

    function createChannel(
        bytes32[] calldata assetIds,
        uint32 horizon,
        uint32 periodLength,
        uint32 maxCallsPerDay,
        uint32 maxSubscribers,
        uint128 pricePerPeriod,
        uint32 fullPaySkill,
        string calldata metadataURI,
        bytes32 metadataHash
    ) external returns (uint64 channelId) {
        _checkTerms(horizon, periodLength, maxCallsPerDay, maxSubscribers, pricePerPeriod, fullPaySkill);
        _checkAssets(assetIds);
        _checkMetadata(metadataURI, metadataHash);

        channelId = ++channelCount;
        Channel storage c = _channels[channelId];
        c.seller = msg.sender;
        c.horizon = horizon;
        c.periodLength = periodLength;
        c.maxCallsPerDay = maxCallsPerDay;
        c.maxSubscribers = maxSubscribers;
        c.pricePerPeriod = pricePerPeriod;
        c.fullPaySkill = fullPaySkill;
        c.acceptingSubscribers = true;
        c.assetSetHash = keccak256(abi.encode(assetIds));
        c.metadataURI = metadataURI;
        c.metadataHash = metadataHash;
        _channelAssets[channelId] = assetIds;

        emit ChannelCreated(
            channelId,
            msg.sender,
            assetIds,
            horizon,
            periodLength,
            maxCallsPerDay,
            maxSubscribers,
            pricePerPeriod,
            fullPaySkill,
            metadataURI,
            metadataHash
        );
    }

    /// @notice Affects new subscriptions only.
    function setPrice(uint64 channelId, uint128 newPrice) external {
        Channel storage c = _sellerChannel(channelId);
        if (newPrice < _minPrice()) revert InvalidChannelTerms();
        c.pricePerPeriod = newPrice;
        emit ChannelPriceSet(channelId, newPrice);
    }

    function setAcceptingSubscribers(uint64 channelId, bool accepting) external {
        Channel storage c = _sellerChannel(channelId);
        if (c.retired) revert ChannelIsRetired();
        c.acceptingSubscribers = accepting;
        emit ChannelAcceptingSet(channelId, accepting);
    }

    function setMetadata(uint64 channelId, string calldata uri, bytes32 hash) external {
        Channel storage c = _sellerChannel(channelId);
        _checkMetadata(uri, hash);
        c.metadataURI = uri;
        c.metadataHash = hash;
        emit ChannelMetadataSet(channelId, uri, hash);
    }

    /// @notice Irreversible. Blocks new calls and new subscriptions.
    function retire(uint64 channelId) external {
        Channel storage c = _sellerChannel(channelId);
        if (c.retired) revert ChannelIsRetired();
        c.retired = true;
        c.acceptingSubscribers = false;
        emit ChannelRetired(channelId);
    }

    // ================================================================== calls

    /// @notice Commits a call. The time-lock ciphertext is emitted, not stored.
    /// The daily cap counts calls per UTC day (block.timestamp / 1 days).
    function commitCall(uint64 channelId, bytes32 commitment, bytes calldata tlockCiphertext)
        external
        returns (uint256 callId)
    {
        Channel storage c = _sellerChannel(channelId);
        if (c.retired) revert ChannelIsRetired();
        if (tlockCiphertext.length == 0 || tlockCiphertext.length > MAX_CIPHERTEXT) revert CiphertextSize();
        if (commitment == bytes32(0)) revert BadReveal();

        DayBucket storage b = _dayBuckets[channelId];
        uint64 today = uint64(block.timestamp / 1 days);
        if (b.dayIndex != today) {
            b.dayIndex = today;
            b.count = 0;
        }
        if (b.count >= c.maxCallsPerDay) revert DailyCallLimit();
        b.count += 1;

        uint64 seq = c.callCount;
        c.callCount = seq + 1;
        callId = ++callCount;

        Call storage k = _calls[callId];
        k.channelId = channelId;
        k.seq = seq;
        k.committedAt = uint40(block.timestamp);
        k.status = CallStatus.COMMITTED;
        k.commitment = commitment;
        _callIdAt[channelId][seq] = callId;

        emit CallCommitted(callId, channelId, seq, msg.sender, commitment, tlockCiphertext);
    }

    /// @notice Permissionless. Reveals a call and proves its start and end prices with Chainlink rounds:
    /// the start round is the first round updated at or after the commit, the end round the first
    /// round updated at or after commit + horizon.
    function resolve(
        uint256 callId,
        bytes32 assetId,
        uint16 probUpBps,
        bytes32 salt,
        uint80 startRoundId,
        uint80 endRoundId
    ) external {
        Call storage k = _calls[callId];
        (address feed, uint32 maxStartLag, uint256 target) = _checkReveal(k, assetId, probUpBps, salt);

        (int256 startAnswer, uint256 startAt) = _proveRound(feed, startRoundId, k.committedAt);
        k.assetId = assetId;
        k.probUpBps = probUpBps;
        k.startRoundId = startRoundId;
        k.startAnswer = startAnswer;

        if (startAt - k.committedAt > maxStartLag || startAt >= target) {
            // The first price after the commit came too late to score fairly, or no price moved
            // between the commit and the horizon (e.g. a Stock Token call made while markets were closed).
            k.status = CallStatus.VOID;
        } else {
            if (endRoundId == startRoundId) revert BadRound();
            (int256 endAnswer,) = _proveRound(feed, endRoundId, target);
            (CallStatus status, int64 score) = Scoring.scoreCall(probUpBps, startAnswer, endAnswer);
            k.status = status;
            k.score = score;
            k.endRoundId = endRoundId;
            k.endAnswer = endAnswer;
        }
        _emitResolved(callId, k, salt);
    }

    /// @notice Permissionless, after the resolve window. If any channel asset had no price at the horizon,
    /// the call is VOID; otherwise the seller failed to reveal and the call scores the worst value.
    function expire(uint256 callId) external {
        Call storage k = _calls[callId];
        if (k.status == CallStatus.NONE) revert CallNotFound();
        if (k.status != CallStatus.COMMITTED) revert NotCommitted();
        Channel storage c = _channels[k.channelId];
        uint256 target = uint256(k.committedAt) + c.horizon;
        if (block.timestamp <= target + config.resolveWindow()) revert ResolveWindowOpen();

        CallStatus status = CallStatus.UNREVEALED;
        int64 score = Scoring.UNREVEALED_SCORE;
        bytes32[] storage ids = _channelAssets[k.channelId];
        for (uint256 i; i < ids.length; ++i) {
            if (!_hasPriceAtOrAfter(config.asset(ids[i]).feed, target)) {
                status = CallStatus.VOID;
                score = 0;
                break;
            }
        }
        k.status = status;
        k.score = score;
        emit CallExpired(callId, k.channelId, status, score);
    }

    // ================================================================== escrow hooks

    /// @notice Takes a seat. Called only by the escrow inside subscribe.
    /// @return price current price per period
    /// @return periodLength channel period length
    /// @return startSeq channel call count at subscription time
    function onSubscribe(uint64 channelId) external returns (uint128 price, uint32 periodLength, uint64 startSeq) {
        if (msg.sender != escrow) revert NotEscrow();
        Channel storage c = _channels[channelId];
        if (c.seller == address(0)) revert ChannelNotFound();
        if (c.retired) revert ChannelIsRetired();
        if (!c.acceptingSubscribers) revert NotAccepting();
        if (c.activeSubscribers >= c.maxSubscribers) revert ChannelFull();
        c.activeSubscribers += 1;
        emit ChannelSubscribersChanged(channelId, c.activeSubscribers);
        return (c.pricePerPeriod, c.periodLength, c.callCount);
    }

    /// @notice Releases a seat at the end of a period. Called only by the escrow.
    function onClose(uint64 channelId) external {
        if (msg.sender != escrow) revert NotEscrow();
        Channel storage c = _channels[channelId];
        c.activeSubscribers -= 1;
        emit ChannelSubscribersChanged(channelId, c.activeSubscribers);
    }

    // ================================================================== views

    function channel(uint64 channelId) external view returns (Channel memory) {
        return _channels[channelId];
    }

    function channelAssets(uint64 channelId) external view returns (bytes32[] memory) {
        return _channelAssets[channelId];
    }

    function call_(uint256 callId) external view returns (Call memory) {
        return _calls[callId];
    }

    function callIdAt(uint64 channelId, uint64 seq) external view returns (uint256) {
        return _callIdAt[channelId][seq];
    }

    function callsToday(uint64 channelId) external view returns (uint32) {
        DayBucket memory b = _dayBuckets[channelId];
        // slither-disable-next-line incorrect-equality
        return b.dayIndex == uint64(block.timestamp / 1 days) ? b.count : 0;
    }

    function commitmentOf(uint64 channelId, bytes32 assetId, uint16 probUpBps, bytes32 salt)
        external
        view
        returns (bytes32)
    {
        return Commitment.compute(block.chainid, address(this), channelId, assetId, probUpBps, salt);
    }

    // ================================================================== internal

    function _sellerChannel(uint64 channelId) private view returns (Channel storage c) {
        c = _channels[channelId];
        if (c.seller == address(0)) revert ChannelNotFound();
        if (c.seller != msg.sender) revert NotSeller();
    }

    function _minPrice() private view returns (uint128) {
        return uint128(10 ** config.usdgDecimals());
    }

    function _checkTerms(
        uint32 horizon,
        uint32 periodLength,
        uint32 maxCallsPerDay,
        uint32 maxSubscribers,
        uint128 price,
        uint32 fullPaySkill
    ) private view {
        if (
            !config.isAllowedHorizon(horizon) || !config.isAllowedPeriod(periodLength) || maxCallsPerDay == 0
                || maxCallsPerDay > 96 || maxSubscribers == 0 || maxSubscribers > 1000 || price < _minPrice()
                || fullPaySkill < Scoring.FULL_PAY_SKILL_MIN || fullPaySkill > Scoring.FULL_PAY_SKILL_MAX
        ) revert InvalidChannelTerms();
    }

    function _checkAssets(bytes32[] calldata assetIds) private view {
        uint256 len = assetIds.length;
        if (len == 0 || len > MAX_ASSETS) revert InvalidAssets();
        for (uint256 i; i < len; ++i) {
            if (i > 0 && assetIds[i] <= assetIds[i - 1]) revert InvalidAssets();
            Asset memory a = config.asset(assetIds[i]);
            if (a.feed == address(0) || !a.enabled) revert InvalidAssets();
        }
    }

    function _checkMetadata(string calldata uri, bytes32 hash) private pure {
        uint256 len = bytes(uri).length;
        if (len == 0 || len > MAX_METADATA_URI || hash == bytes32(0)) revert InvalidMetadata();
    }

    /// @dev Checks timing, the reveal against the commitment, channel membership and the probability.
    function _checkReveal(Call storage k, bytes32 assetId, uint16 probUpBps, bytes32 salt)
        private
        view
        returns (address feed, uint32 maxStartLag, uint256 target)
    {
        if (k.status == CallStatus.NONE) revert CallNotFound();
        if (k.status != CallStatus.COMMITTED) revert NotCommitted();
        target = uint256(k.committedAt) + _channels[k.channelId].horizon;
        if (block.timestamp < target) revert HorizonNotReached();
        if (block.timestamp > target + config.resolveWindow()) revert ResolveWindowClosed();
        if (Commitment.compute(block.chainid, address(this), k.channelId, assetId, probUpBps, salt) != k.commitment) {
            revert BadReveal();
        }
        if (!_inChannel(k.channelId, assetId)) revert AssetNotInChannel();
        uint40 disabledAt = config.assetDisabledAt(assetId);
        if (disabledAt != 0 && k.committedAt >= disabledAt) revert AssetNotInChannel();
        if (!Scoring.isValidProbability(probUpBps)) revert BadProbability();
        Asset memory a = config.asset(assetId);
        return (a.feed, a.maxStartLag, target);
    }

    function _emitResolved(uint256 callId, Call storage k, bytes32 salt) private {
        emit CallResolved(
            callId,
            k.channelId,
            k.assetId,
            k.probUpBps,
            salt,
            k.startRoundId,
            k.endRoundId,
            k.startAnswer,
            k.endAnswer,
            k.status,
            k.score
        );
    }

    /// @dev Binary search over the channel's sorted asset list.
    function _inChannel(uint64 channelId, bytes32 assetId) private view returns (bool) {
        bytes32[] storage ids = _channelAssets[channelId];
        uint256 lo = 0;
        uint256 hi = ids.length;
        while (lo < hi) {
            uint256 mid = (lo + hi) / 2;
            bytes32 v = ids[mid];
            if (v == assetId) return true;
            if (v < assetId) lo = mid + 1;
            else hi = mid;
        }
        return false;
    }

    /// @dev Proves `roundId` is the first round of `feed` updated at or after `t`.
    function _proveRound(address feed, uint80 roundId, uint256 t)
        private
        view
        returns (int256 answer, uint256 updatedAt)
    {
        if (uint64(roundId) == 0) revert BadRound();
        // Only the answer and update time are needed for the proof.
        // slither-disable-next-line unused-return
        (, answer,, updatedAt,) = IAggregatorProxy(feed).getRoundData(roundId);
        if (updatedAt < t || updatedAt == 0 || answer <= 0) revert BadRound();
        if (_prevRoundUpdatedAt(feed, roundId) >= t) revert BadRound();
    }

    /// @dev Proxy round IDs are (phaseId << 64) | aggregatorRoundId.
    function _prevRoundUpdatedAt(address feed, uint80 roundId) private view returns (uint256 updatedAt) {
        uint16 phaseId = uint16(roundId >> 64);
        uint64 aggRound = uint64(roundId);
        if (aggRound > 1) {
            // slither-disable-next-line unused-return
            (,,, updatedAt,) = IAggregatorProxy(feed).getRoundData(roundId - 1);
            return updatedAt;
        }
        if (phaseId <= 1) return 0;
        address prevAgg = IAggregatorProxy(feed).phaseAggregators(phaseId - 1);
        if (prevAgg == address(0)) return 0;
        uint256 lastRound = IAggregatorRound(prevAgg).latestRound();
        if (lastRound == 0) return 0;
        uint80 prevId = (uint80(phaseId - 1) << 64) | uint80(lastRound);
        // slither-disable-next-line unused-return
        (,,, updatedAt,) = IAggregatorProxy(feed).getRoundData(prevId);
    }

    /// @dev True if the feed's latest round was updated at or after `t`. A reverting feed counts as no price.
    function _hasPriceAtOrAfter(address feed, uint256 t) private view returns (bool) {
        // slither-disable-next-line unused-return
        try IAggregatorProxy(feed).latestRoundData() returns (uint80, int256, uint256, uint256 updatedAt, uint80) {
            return updatedAt >= t;
        } catch {
            return false;
        }
    }
}
