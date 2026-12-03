import { describe, expect, it } from "vitest";
import { DrandOpener, OPEN_MARGIN_SECONDS, QUICKNET, lockRoundFor, lockToRound, lockedRound, roundAtOrAfter, roundTime } from "../src/tlock.js";

describe("time-lock", () => {
  it("locks to the first round at or after horizon plus margin", () => {
    const now = 1_765_000_000;
    const r = lockRoundFor(now, 3600);
    expect(roundTime(r)).toBeGreaterThanOrEqual(now + 3600 + OPEN_MARGIN_SECONDS);
    expect(roundTime(r) - QUICKNET.periodSeconds).toBeLessThan(now + 3600 + OPEN_MARGIN_SECONDS);
    expect(roundAtOrAfter(QUICKNET.genesisTime)).toBe(1);
    expect(roundAtOrAfter(QUICKNET.genesisTime + 3)).toBe(2);
    expect(roundAtOrAfter(QUICKNET.genesisTime + 4)).toBe(3);
  });

  it("encrypts offline to a round recorded in the ciphertext, within the contract's size limit", async () => {
    const plaintext = `{"assetId":"0x${"e".repeat(64)}","channelId":"12","probUpBps":7200,"salt":"0x${"1".repeat(64)}","v":1}`;
    const ct = await lockToRound(plaintext, 30_000_000);
    expect(lockedRound(ct)).toBe(30_000_000);
    expect((ct.length - 2) / 2).toBeLessThanOrEqual(2048);
    const text = Buffer.from(ct.slice(2), "hex").toString();
    expect(text).toMatch(/^-----BEGIN AGE ENCRYPTED FILE-----/);
    expect(text).not.toContain("probUpBps");
  });

  it("does not try to open before the round", async () => {
    const ct = await lockToRound("x", 99_000_000);
    expect(await new DrandOpener(["https://drand.invalid"]).open(ct)).toBeUndefined();
  });

  it.skipIf(!process.env.NETWORK_TESTS)("opens against drand quicknet once the round is out", async () => {
    const round = roundAtOrAfter(Math.floor(Date.now() / 1000)) - 2;
    const ct = await lockToRound("opened", round);
    expect(await new DrandOpener(["https://api.drand.sh"]).open(ct)).toBe("opened");
  });
});
