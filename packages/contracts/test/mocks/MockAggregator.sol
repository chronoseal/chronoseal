// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice One Chainlink aggregator phase with its own round numbering.
contract MockAggregator {
    struct Round {
        int256 answer;
        uint256 updatedAt;
    }

    mapping(uint256 => Round) public rounds;
    uint256 public latestRound;
    address public immutable proxy;

    constructor() {
        proxy = msg.sender;
    }

    function push(int256 answer, uint256 updatedAt) external returns (uint256 roundNumber) {
        require(msg.sender == proxy, "only proxy");
        roundNumber = ++latestRound;
        rounds[roundNumber] = Round(answer, updatedAt);
    }
}

/// @notice Minimal Chainlink AggregatorProxy with phases. Round IDs are (phaseId << 64) | aggregatorRound.
contract MockAggregatorProxy {
    uint8 public immutable decimals;
    string public description;
    uint16 public phaseId;
    mapping(uint16 => address) public phaseAggregators;
    bool public broken;

    constructor(uint8 decimals_, string memory description_) {
        decimals = decimals_;
        description = description_;
        _newPhase();
    }

    function newPhase() external {
        _newPhase();
    }

    function clearPhase(uint16 p) external {
        phaseAggregators[p] = address(0);
    }

    function setBroken(bool b) external {
        broken = b;
    }

    function push(int256 answer, uint256 updatedAt) external returns (uint80 roundId) {
        uint256 r = MockAggregator(phaseAggregators[phaseId]).push(answer, updatedAt);
        roundId = uint80((uint256(phaseId) << 64) | r);
    }

    function getRoundData(uint80 roundId) public view returns (uint80, int256, uint256, uint256, uint80) {
        require(!broken, "broken");
        uint16 p = uint16(roundId >> 64);
        uint64 r = uint64(roundId);
        address agg = phaseAggregators[p];
        require(agg != address(0), "No data present");
        (int256 answer, uint256 updatedAt) = MockAggregator(agg).rounds(r);
        require(updatedAt != 0, "No data present");
        return (roundId, answer, updatedAt, updatedAt, roundId);
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        require(!broken, "broken");
        uint256 r = MockAggregator(phaseAggregators[phaseId]).latestRound();
        if (r == 0) {
            require(phaseId > 1, "No data present");
            uint16 prev = phaseId - 1;
            uint256 pr = MockAggregator(phaseAggregators[prev]).latestRound();
            return getRoundData(uint80((uint256(prev) << 64) | pr));
        }
        return getRoundData(uint80((uint256(phaseId) << 64) | r));
    }

    function _newPhase() private {
        phaseId += 1;
        phaseAggregators[phaseId] = address(new MockAggregator());
    }
}

/// @notice A feed that answers but has never been updated.
contract StaleAggregator {
    function decimals() external pure returns (uint8) {
        return 8;
    }

    function latestRoundData() external pure returns (uint80, int256, uint256, uint256, uint80) {
        return (0, 0, 0, 0, 0);
    }
}
