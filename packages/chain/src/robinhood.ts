import { defineChain, type Chain } from "viem";

/** Robinhood Chain mainnet (Arbitrum Orbit). Chain ID 4663, ETH gas. */
export const robinhoodChain: Chain = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://rpc.mainnet.chain.robinhood.com"] },
  },
  blockExplorers: {
    default: { name: "Blockscout", url: "https://robinhoodchain.blockscout.com" },
  },
});

/** Public RPC: rate-limited and meant for wallets and fallbacks, never for production backends. */
export const PUBLIC_RPC_URL = "https://rpc.mainnet.chain.robinhood.com";

/** USDG on Robinhood Chain. Decimals are read onchain, never assumed. */
export const USDG_ADDRESS = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168" as const;
