// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {
    Call,
    CallStatus,
    Channel,
    Subscription,
    SUB_ACTIVE,
    SUB_CLOSED,
    SUB_ACCUMULATING,
    SUB_SETTLED
} from "./Types.sol";
import {IChronosealConfig} from "./interfaces/IChronosealConfig.sol";
import {CallBook} from "./CallBook.sol";
import {Scoring} from "./libraries/Scoring.sol";
import "./Errors.sol";

/// @title SubscriptionEscrow
/// @notice Holds a buyer's USDG for one period, scores the period's calls from CallBook, and pays the
/// seller a share matching measured skill. The buyer receives the rest; never more than they paid.
/// There is no cancellation and no admin path to move funds.
contract SubscriptionEscrow is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IChronosealConfig public immutable config;
    CallBook public immutable callBook;
    IERC20 public immutable usdg;

    uint256 public subscriptionCount;
    /// @notice Sum of prices of subscriptions not yet settled. Always equals this contract's USDG held for them.
    uint256 public totalEscrowed;

    mapping(uint256 => Subscription) private _subs;

    event Subscribed(
        uint256 indexed subId,
        uint64 indexed channelId,
        address indexed buyer,
        bytes32 deliveryKey,
        uint128 price,
        uint40 startTime,
        uint40 endTime,
        uint64 startSeq
    );
    event DeliveryKeySet(uint256 indexed subId, bytes32 deliveryKey);
    event PeriodClosed(uint256 indexed subId, uint64 indexed channelId);
    event Accumulated(uint256 indexed subId, uint64 cursor, uint32 n, int128 sumScore);
    event Settled(
        uint256 indexed subId,
        uint64 indexed channelId,
        address indexed buyer,
        address seller,
        uint32 n,
        int128 sumScore,
        uint256 qWad,
        uint128 sellerAmount,
        uint128 feeAmount,
        uint128 refundAmount
    );

    constructor(IChronosealConfig config_, CallBook callBook_) {
        if (address(config_) == address(0) || address(callBook_) == address(0)) revert ZeroAddress();
        config = config_;
        callBook = callBook_;
        usdg = IERC20(config_.usdg());
    }

    // ================================================================== buyer

    /// @notice Subscribes for one period at the channel's current price, which must not exceed `maxPrice`.
    /// Requires an exact USDG approval for the price.
    function subscribe(uint64 channelId, bytes32 deliveryKey, uint128 maxPrice)
        external
        nonReentrant
        returns (uint256 subId)
    {
        return _subscribe(channelId, deliveryKey, maxPrice);
    }

    /// @notice Same as subscribe, with an EIP-2612 permit for the price. Used only when USDG supports permit.
    /// A failed permit is ignored so a front-run permit cannot block the subscription; the transfer then
    /// relies on the existing allowance.
    function subscribeWithPermit(
        uint64 channelId,
        bytes32 deliveryKey,
        uint128 maxPrice,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant returns (uint256 subId) {
        try IERC20Permit(address(usdg)).permit(msg.sender, address(this), maxPrice, deadline, v, r, s) {} catch {}
        return _subscribe(channelId, deliveryKey, maxPrice);
    }

    /// @notice Rotates the delivery key while the period is running.
    function setDeliveryKey(uint256 subId, bytes32 newKey) external {
        Subscription storage s = _subs[subId];
        if (s.buyer != msg.sender) revert NotBuyer();
        if (s.state != SUB_ACTIVE) revert NotActive();
        if (newKey == bytes32(0)) revert InvalidDeliveryKey();
        s.deliveryKey = newKey;
        emit DeliveryKeySet(subId, newKey);
    }

    // ================================================================== permissionless settlement

    /// @notice Releases the seat once the period has ended.
    function closePeriod(uint256 subId) external nonReentrant {
        Subscription storage s = _existing(subId);
        if (s.state != SUB_ACTIVE) revert NotActive();
        if (block.timestamp < s.endTime) revert TooEarly();
        _close(subId, s);
    }

    /// @notice Adds the period's call scores, up to `maxIterations` calls per transaction.
    /// The first call fixes `endSeq`, proven as the first call committed at or after the period end.
    /// Calls still unresolved after their resolve window are expired inline.
    function accumulate(uint256 subId, uint64 endSeq, uint32 maxIterations) external nonReentrant {
        Subscription storage s = _existing(subId);
        if (s.state == SUB_SETTLED) revert AlreadySettled();
        Channel memory c = callBook.channel(s.channelId);
        if (block.timestamp < uint256(s.endTime) + c.horizon) revert TooEarly();
        if (maxIterations == 0) revert ParamOutOfBounds();

        if (s.state == SUB_ACTIVE) _close(subId, s);
        if (s.state == SUB_CLOSED) {
            _checkEndSeq(s, c.callCount, endSeq);
            s.endSeq = endSeq;
            s.cursor = s.startSeq;
            s.state = SUB_ACCUMULATING;
        }

        uint64 cursor = s.cursor;
        uint64 stop = s.endSeq;
        if (stop - cursor > maxIterations) stop = cursor + maxIterations;
        uint32 n = s.n;
        int128 sum = s.sumScore;
        for (; cursor < stop; ++cursor) {
            uint256 callId = callBook.callIdAt(s.channelId, cursor);
            Call memory k = callBook.call_(callId);
            if (k.status == CallStatus.COMMITTED) {
                if (block.timestamp <= uint256(k.committedAt) + c.horizon + config.resolveWindow()) {
                    revert CallNotFinal(cursor);
                }
                callBook.expire(callId);
                k = callBook.call_(callId);
            }
            if (k.status != CallStatus.VOID) {
                n += 1;
                sum += k.score;
            }
        }
        s.cursor = cursor;
        s.n = n;
        s.sumScore = sum;
        emit Accumulated(subId, cursor, n, sum);
    }

    /// @notice Pays the seller, the protocol fee and the buyer's refund once every call is counted.
    function finalize(uint256 subId) external nonReentrant {
        Subscription storage s = _existing(subId);
        if (s.state == SUB_SETTLED) revert AlreadySettled();
        if (s.state != SUB_ACCUMULATING || s.cursor != s.endSeq) revert NotAccumulated();

        Channel memory c = callBook.channel(s.channelId);
        uint256 qWad = Scoring.payoutFractionWad(s.n, s.sumScore, c.fullPaySkill, s.minCalls);
        (uint128 sellerAmount, uint128 feeAmount, uint128 refundAmount) = Scoring.split(s.price, qWad, s.feeBps);

        s.state = SUB_SETTLED;
        totalEscrowed -= s.price;

        if (sellerAmount > 0) usdg.safeTransfer(c.seller, sellerAmount);
        if (feeAmount > 0) usdg.safeTransfer(config.treasury(), feeAmount);
        if (refundAmount > 0) usdg.safeTransfer(s.buyer, refundAmount);

        emit Settled(
            subId, s.channelId, s.buyer, c.seller, s.n, s.sumScore, qWad, sellerAmount, feeAmount, refundAmount
        );
    }

    // ================================================================== views

    function subscription(uint256 subId) external view returns (Subscription memory) {
        return _subs[subId];
    }

    // ================================================================== internal

    function _subscribe(uint64 channelId, bytes32 deliveryKey, uint128 maxPrice) private returns (uint256 subId) {
        if (deliveryKey == bytes32(0)) revert InvalidDeliveryKey();
        (uint128 price, uint32 periodLength, uint64 startSeq) = callBook.onSubscribe(channelId);
        if (price > maxPrice) revert PriceAboveMax(price);

        subId = ++subscriptionCount;
        Subscription storage s = _subs[subId];
        s.channelId = channelId;
        s.buyer = msg.sender;
        s.deliveryKey = deliveryKey;
        s.price = price;
        s.startTime = uint40(block.timestamp);
        s.endTime = uint40(block.timestamp + periodLength);
        s.startSeq = startSeq;
        s.feeBps = config.protocolFeeBps();
        s.minCalls = config.minCallsPerPeriod();
        s.state = SUB_ACTIVE;
        totalEscrowed += price;

        usdg.safeTransferFrom(msg.sender, address(this), price);

        emit Subscribed(subId, channelId, msg.sender, deliveryKey, price, s.startTime, s.endTime, startSeq);
    }

    function _existing(uint256 subId) private view returns (Subscription storage s) {
        s = _subs[subId];
        if (s.buyer == address(0)) revert NotActive();
    }

    function _close(uint256 subId, Subscription storage s) private {
        s.state = SUB_CLOSED;
        callBook.onClose(s.channelId);
        emit PeriodClosed(subId, s.channelId);
    }

    /// @dev endSeq must split the channel's calls at the period end:
    /// every call before it was committed before endTime, and the call at it (if any) at or after endTime.
    function _checkEndSeq(Subscription storage s, uint64 channelCallCount, uint64 endSeq) private view {
        if (endSeq < s.startSeq || endSeq > channelCallCount) revert BadEndSeq();
        if (endSeq < channelCallCount) {
            Call memory atEnd = callBook.call_(callBook.callIdAt(s.channelId, endSeq));
            if (atEnd.committedAt < s.endTime) revert BadEndSeq();
        }
        if (endSeq > s.startSeq) {
            Call memory beforeEnd = callBook.call_(callBook.callIdAt(s.channelId, endSeq - 1));
            if (beforeEnd.committedAt >= s.endTime) revert BadEndSeq();
        }
    }
}
