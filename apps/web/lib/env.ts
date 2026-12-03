/** Public settings, read at build time. Empty values hide the rows that use them. */
export const env = {
  apiUrl: (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1").replace(/\/$/, ""),
  appUrl: (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, ""),
  explorerUrl: (process.env.NEXT_PUBLIC_EXPLORER_URL ?? "https://robinhoodchain.blockscout.com").replace(/\/$/, ""),
  supportEmail: process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? "",
  securityEmail: process.env.NEXT_PUBLIC_SECURITY_EMAIL ?? "",
  xHandle: process.env.NEXT_PUBLIC_X_HANDLE ?? "",
  githubUrl: process.env.NEXT_PUBLIC_GITHUB_URL ?? "https://github.com/chronoseal/chronoseal",
  /** Robinhood Chain RPC for reads and transaction simulation in the browser. */
  rpcUrl: process.env.NEXT_PUBLIC_RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com",
  /** WalletConnect project; without one only browser-extension wallets are offered. */
  walletConnectProjectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? "",
  /** Chainlink L2 sequencer uptime feed; without one the sequencer banner stays hidden. */
  sequencerFeed: process.env.NEXT_PUBLIC_SEQUENCER_UPTIME_FEED ?? "",
  /** Error reporting from browsers; off when empty. */
  sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN ?? "",
  sentryEnvironment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? "production",
} as const;

export const explorer = {
  address: (a: string) => `${env.explorerUrl}/address/${a}`,
  tx: (h: string) => `${env.explorerUrl}/tx/${h}`,
  block: (n: string | number) => `${env.explorerUrl}/block/${n}`,
};
