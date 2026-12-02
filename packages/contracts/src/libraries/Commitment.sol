// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Call commitment encoding. Must match packages/core/src/commitment.ts (shared fixtures).
library Commitment {
    function compute(
        uint256 chainId,
        address callBook,
        uint64 channelId,
        bytes32 assetId,
        uint16 probUpBps,
        bytes32 salt
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(chainId, callBook, channelId, assetId, probUpBps, salt));
    }
}
