import type { Deployment } from "@chronoseal/chain";

/**
 * Contract addresses this SDK release trusts. The API's /v1/config must agree with them, so a
 * compromised API cannot point an agent at other contracts. Filled from deployments/4663.json when
 * the contracts are deployed; each deployment is a new major version of the SDK.
 */
export const PINNED_DEPLOYMENTS: Partial<Record<number, Deployment>> = {};
