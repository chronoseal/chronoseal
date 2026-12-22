import { createRemoteJWKSet, importSPKI, jwtVerify, type CryptoKey, type JWTVerifyGetKey } from "jose";

/** Privy signs its tokens with ES256 under this issuer; the audience is the Privy app ID. */
export const PRIVY_ISSUER = "privy.io";

/** Where Privy publishes an app's current public signing keys. */
export const privyKeysUrl = (appId: string) => `https://auth.privy.io/api/v1/apps/${encodeURIComponent(appId)}/jwks.json`;

export interface PrivySettings {
  appId: string;
  /** A fixed public key (PEM). When null, the keys Privy publishes at keysUrl are used, which follows key rotation. */
  verificationKey: string | null;
  keysUrl: string;
}

interface LinkedAccount {
  type?: unknown;
  chain_type?: unknown;
  connector_type?: unknown;
  address?: unknown;
}

const fixed = new Map<string, Promise<CryptoKey>>();
const published = new Map<string, JWTVerifyGetKey>();

function keyFor(cfg: PrivySettings): JWTVerifyGetKey | Promise<CryptoKey> {
  if (cfg.verificationKey) {
    let k = fixed.get(cfg.verificationKey);
    if (!k) {
      k = importSPKI(cfg.verificationKey, "ES256");
      fixed.set(cfg.verificationKey, k);
    }
    return k;
  }
  let set = published.get(cfg.keysUrl);
  if (!set) {
    // Fetched on first use, cached, and fetched again when a token names a key it doesn't have.
    set = createRemoteJWKSet(new URL(cfg.keysUrl), { timeoutDuration: 5_000, cooldownDuration: 30_000, cacheMaxAge: 3_600_000 });
    published.set(cfg.keysUrl, set);
  }
  return set;
}

/**
 * Checks a Privy identity token and returns the external Ethereum wallets it says the user proved
 * they control, lower-cased. Throws when the token is not genuine, expired or for another app.
 */
export async function verifiedWallets(token: string, cfg: PrivySettings, now: Date): Promise<string[]> {
  const options = { issuer: PRIVY_ISSUER, audience: cfg.appId, algorithms: ["ES256"], currentDate: now };
  const key = keyFor(cfg);
  const { payload } = typeof key === "function" ? await jwtVerify(token, key, options) : await jwtVerify(token, await key, options);
  const raw = payload.linked_accounts;
  const accounts: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!Array.isArray(accounts)) return [];
  return (accounts as LinkedAccount[])
    .filter((a) => a.type === "wallet" && a.chain_type === "ethereum" && a.connector_type !== "embedded" && typeof a.address === "string")
    .map((a) => (a.address as string).toLowerCase());
}
