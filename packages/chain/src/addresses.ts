import { getAddress, isAddress, type Address, type Hex } from "viem";

/** Contents of deployments/<chainId>.json, written by the deploy script. */
export interface Deployment {
  chainId: number;
  config: Address;
  callBook: Address;
  escrow: Address;
  timelock: Address;
  safe: Address;
  usdg: Address;
  deploymentBlock: bigint;
  commit: string;
  configCodehash?: Hex;
  callBookCodehash?: Hex;
  escrowCodehash?: Hex;
}

function addr(raw: unknown, field: string): Address {
  if (typeof raw !== "string" || !isAddress(raw)) throw new Error(`deployment.${field} must be an address`);
  return getAddress(raw);
}

/** Validates a parsed deployment file. Throws with the first problem found. */
export function parseDeployment(raw: unknown, expectedChainId?: number): Deployment {
  if (typeof raw !== "object" || raw === null) throw new Error("deployment must be an object");
  const o = raw as Record<string, unknown>;
  const chainId = Number(o.chainId);
  if (!Number.isInteger(chainId) || chainId <= 0) throw new Error("deployment.chainId must be a positive integer");
  if (expectedChainId !== undefined && chainId !== expectedChainId) {
    throw new Error(`deployment is for chain ${chainId}, expected ${expectedChainId}`);
  }
  const block = o.deploymentBlock;
  if (typeof block !== "number" && typeof block !== "string") throw new Error("deployment.deploymentBlock is required");
  return {
    chainId,
    config: addr(o.config, "config"),
    callBook: addr(o.callBook, "callBook"),
    escrow: addr(o.escrow, "escrow"),
    timelock: addr(o.timelock, "timelock"),
    safe: addr(o.safe, "safe"),
    usdg: addr(o.usdg, "usdg"),
    deploymentBlock: BigInt(block),
    commit: typeof o.commit === "string" ? o.commit : "",
    configCodehash: o.configCodehash as Hex | undefined,
    callBookCodehash: o.callBookCodehash as Hex | undefined,
    escrowCodehash: o.escrowCodehash as Hex | undefined,
  };
}

/** Same check the SDK uses to refuse an API that reports different contract addresses. */
export function sameContracts(a: Pick<Deployment, "config" | "callBook" | "escrow">, b: Pick<Deployment, "config" | "callBook" | "escrow">): boolean {
  return (
    a.config.toLowerCase() === b.config.toLowerCase() &&
    a.callBook.toLowerCase() === b.callBook.toLowerCase() &&
    a.escrow.toLowerCase() === b.escrow.toLowerCase()
  );
}
