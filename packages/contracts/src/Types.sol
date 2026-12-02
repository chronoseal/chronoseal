// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

enum AssetClass {
    CRYPTO,
    STOCK
}

/// @notice A registered asset. `token` is informational and is never transferred.
struct Asset {
    address feed; // Chainlink AggregatorV3 proxy on Robinhood Chain
    address token; // WETH or Stock Token address
    AssetClass class_;
    uint32 maxStartLag; // max seconds between commit and the first price round
    bool enabled;
}

enum CallStatus {
    NONE,
    COMMITTED,
    RESOLVED,
    VOID,
    UNREVEALED
}

struct Channel {
    address seller;
    uint32 horizon;
    uint32 periodLength;
    uint32 maxCallsPerDay;
    uint32 maxSubscribers;
    uint32 activeSubscribers;
    uint64 callCount;
    uint128 pricePerPeriod;
    uint32 fullPaySkill;
    bool acceptingSubscribers;
    bool retired;
    bytes32 assetSetHash;
    string metadataURI;
    bytes32 metadataHash;
}

struct Call {
    uint64 channelId;
    uint64 seq;
    uint40 committedAt;
    CallStatus status;
    bytes32 commitment;
    bytes32 assetId;
    uint16 probUpBps;
    int64 score;
    uint80 startRoundId;
    uint80 endRoundId;
    int256 startAnswer;
    int256 endAnswer;
}

// Subscription states.
uint8 constant SUB_ACTIVE = 0;
uint8 constant SUB_CLOSED = 1;
uint8 constant SUB_ACCUMULATING = 2;
uint8 constant SUB_SETTLED = 3;

struct Subscription {
    uint64 channelId;
    address buyer;
    bytes32 deliveryKey;
    uint128 price;
    uint40 startTime;
    uint40 endTime;
    uint64 startSeq;
    uint64 endSeq;
    uint64 cursor;
    uint32 n;
    int128 sumScore;
    uint16 feeBps;
    uint32 minCalls;
    uint8 state;
}
