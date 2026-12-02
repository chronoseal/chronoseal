import pino from "pino";
import { hexToBytes, type Hex } from "viem";
import { memoryDatabase } from "@chronoseal/db/memory";
import type { Database } from "@chronoseal/db";
import { localChain, type LocalChain } from "@chronoseal/testkit";
import type { Decryptor } from "../src/decrypt.js";
import { Indexer } from "../src/indexer/indexer.js";
import { Keepers } from "../src/keepers/keepers.js";
import { TxSender } from "../src/keepers/sender.js";

/** Test ciphertexts carry the plaintext bytes directly; production uses drand time-lock decryption. */
export class PlaintextBytesDecryptor implements Decryptor {
  async decrypt(ciphertext: Hex): Promise<string | undefined> {
    return new TextDecoder().decode(hexToBytes(ciphertext));
  }
}

export const silent = pino({ level: "silent" });

export async function setup(chain: LocalChain): Promise<{ db: Database; close: () => Promise<void>; indexer: Indexer; keepers: Keepers }> {
  const { db, close } = await memoryDatabase();
  const contracts = { config: chain.deployment.config, callBook: chain.deployment.callBook, escrow: chain.deployment.escrow };
  const indexer = new Indexer(db, chain.publicClient, { contracts, deploymentBlock: 0n, maxRange: 50, reorgDepth: 16, finalityDepthFallback: 16 }, silent);
  const sender = new TxSender(chain.publicClient, chain.keeper, { ...localChain, rpcUrls: { default: { http: [chain.url] } } }, chain.url, 100);
  const keepers = new Keepers(db, chain.publicClient, sender, new PlaintextBytesDecryptor(), { contracts, chainId: 4663, minBalanceEth: 0.05 }, silent);
  return { db, close, indexer, keepers };
}
