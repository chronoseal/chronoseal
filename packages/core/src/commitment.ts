import { encodeAbiParameters, keccak256, toBytes, type Address, type Hex } from "viem";
import { isValidProbability } from "./scoring.js";

export interface CommitmentInput {
  chainId: number | bigint;
  callBook: Address;
  channelId: bigint;
  assetId: Hex;
  probUpBps: number;
  salt: Hex;
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/;

/** assetId = keccak256(bytes(symbol)), e.g. "ETH/USD" or "NVDA". */
export function assetIdFromSymbol(symbol: string): Hex {
  if (symbol.length === 0) throw new Error("symbol must not be empty");
  return keccak256(toBytes(symbol));
}

/**
 * commitment = keccak256(abi.encode(chainid, callBook, channelId, assetId, probUpBps, salt)).
 * Identical to CallBook.commitmentOf.
 */
export function computeCommitment(input: CommitmentInput): Hex {
  if (!HEX32.test(input.assetId)) throw new Error("assetId must be 32 bytes hex");
  if (!HEX32.test(input.salt)) throw new Error("salt must be 32 bytes hex");
  if (!isValidProbability(input.probUpBps)) throw new Error("probUpBps out of range");
  if (input.channelId < 0n || input.channelId >= 2n ** 64n) throw new Error("channelId must fit uint64");
  return keccak256(
    encodeAbiParameters(
      [
        { type: "uint256" },
        { type: "address" },
        { type: "uint64" },
        { type: "bytes32" },
        { type: "uint16" },
        { type: "bytes32" },
      ],
      [BigInt(input.chainId), input.callBook, input.channelId, input.assetId, input.probUpBps, input.salt],
    ),
  );
}

/** 32 random bytes from the platform CSPRNG. */
export function randomSalt(): Hex {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}` as Hex;
}
