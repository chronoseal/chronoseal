import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PINNED_DEPLOYMENTS } from "../src/deployments.js";

describe("pinned contracts", () => {
  it("trust exactly the Robinhood Chain deployment on record", () => {
    const onRecord = JSON.parse(readFileSync(new URL("../../../deployments/4663.json", import.meta.url), "utf8"));
    const pinned = PINNED_DEPLOYMENTS[4663]!;
    expect({ ...pinned, deploymentBlock: Number(pinned.deploymentBlock) }).toEqual(onRecord);
  });
});
