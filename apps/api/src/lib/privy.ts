import { importSPKI, jwtVerify, type CryptoKey } from "jose";

/** Privy signs its tokens with ES256 under this issuer; the audience is the Privy app ID. */
export const PRIVY_ISSUER = "privy.io";

interface LinkedAccount {
  type?: unknown;
  chain_type?: unknown;
  connector_type?: unknown;
  address?: unknown;
}

const keys = new Map<string, Promise<CryptoKey>>();

function key(pem: string): Promise<CryptoKey> {
  let k = keys.get(pem);
  if (!k) {
    k = importSPKI(pem, "ES256");
    keys.set(pem, k);
  }
  return k;
}

/**
 * Checks a Privy identity token and returns the external Ethereum wallets it says the user proved
 * they control, lower-cased. Throws when the token is not genuine, expired or for another app.
 */
export async function verifiedWallets(token: string, cfg: { appId: string; verificationKey: string }, now: Date): Promise<string[]> {
  const { payload } = await jwtVerify(token, await key(cfg.verificationKey), {
    issuer: PRIVY_ISSUER,
    audience: cfg.appId,
    algorithms: ["ES256"],
    currentDate: now,
  });
  const raw = payload.linked_accounts;
  const accounts: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!Array.isArray(accounts)) return [];
  return (accounts as LinkedAccount[])
    .filter((a) => a.type === "wallet" && a.chain_type === "ethereum" && a.connector_type !== "embedded" && typeof a.address === "string")
    .map((a) => (a.address as string).toLowerCase());
}
