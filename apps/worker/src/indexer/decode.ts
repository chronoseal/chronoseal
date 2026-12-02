import { decodeEventLog, type Abi, type Address, type Log } from "viem";
import { callBookAbi, configAbi, escrowAbi } from "@chronoseal/chain";

export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

export interface DecodedEvent {
  contract: "config" | "callBook" | "escrow";
  eventName: string;
  args: Record<string, Json>;
  blockNumber: bigint;
  blockHash: string;
  txHash: string;
  logIndex: number;
}

/** bigint → decimal string, recursively, so args store as JSON and replay identically. */
export function toJson(v: unknown): Json {
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.map(toJson);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toJson(x)]));
  if (typeof v === "string") return v.startsWith("0x") ? v.toLowerCase() : v;
  return v as Json;
}

export class EventDecoder {
  private readonly byAddress: Map<string, { contract: DecodedEvent["contract"]; abi: Abi }>;

  constructor(addresses: { config: Address; callBook: Address; escrow: Address }) {
    this.byAddress = new Map([
      [addresses.config.toLowerCase(), { contract: "config", abi: configAbi as Abi }],
      [addresses.callBook.toLowerCase(), { contract: "callBook", abi: callBookAbi as Abi }],
      [addresses.escrow.toLowerCase(), { contract: "escrow", abi: escrowAbi as Abi }],
    ]);
  }

  get addresses(): Address[] {
    return [...this.byAddress.keys()] as Address[];
  }

  /** Decodes one log. Logs from unknown addresses or unknown events (e.g. OpenZeppelin internals) return undefined. */
  decode(log: Log): DecodedEvent | undefined {
    const entry = this.byAddress.get(log.address.toLowerCase());
    if (!entry || log.blockNumber === null || log.transactionHash === null || log.logIndex === null || log.blockHash === null) return undefined;
    try {
      const d = decodeEventLog({ abi: entry.abi, data: log.data, topics: log.topics });
      return {
        contract: entry.contract,
        eventName: d.eventName ?? "",
        args: toJson(d.args ?? {}) as Record<string, Json>,
        blockNumber: log.blockNumber,
        blockHash: log.blockHash.toLowerCase(),
        txHash: log.transactionHash.toLowerCase(),
        logIndex: log.logIndex,
      };
    } catch {
      return undefined;
    }
  }
}
