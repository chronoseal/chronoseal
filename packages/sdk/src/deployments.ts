import type { Deployment } from "@chronoseal/chain";

/**
 * Contract addresses this SDK release trusts. The API's /v1/config must agree with them, so a
 * compromised API cannot point an agent at other contracts. Copied from deployments/4663.json (a
 * test keeps them equal); each new deployment is a new major version of the SDK.
 */
export const PINNED_DEPLOYMENTS: Partial<Record<number, Deployment>> = {
  4663: {
    chainId: 4663,
    config: "0xFB4197127bF07DDeAe4CB1b2639b13e5B9473D8D",
    callBook: "0x2801D5cEC9F364CC323E853D6581663c4AE1D7c7",
    escrow: "0x22056f018e6278Dd93DC69f20ecC580C0B0ceaE2",
    timelock: "0xDdFdcC8DC1c0DBAe0C6232b1CaEd1D3AA3F0083F",
    safe: "0x0f2a17Dbf95Bb0908c8E654C4E79ba567d02F050",
    usdg: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    deploymentBlock: 26570555n,
    commit: "8d3e8e0885f43896a7330a93da2b100cb635a609",
    configCodehash: "0x46d2cc26a9e282dca5be3d3971f465e42e8fe3914050efbaaef6bf27057e1005",
    callBookCodehash: "0x9e58ed643cc9119033dc8b7f9c89f8421569990f8d49fd516058b3a4e0a52eee",
    escrowCodehash: "0xadda849deb426ce6793069aeb019b4d0779dffcdb4dab8f1378921e4c262ff65",
  },
};
