import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assetIdFromSymbol,
  computeCommitment,
  decodePlaintext,
  encodePlaintext,
  formatUnitsFixed,
  parseUnitsStrict,
  randomSalt,
  contractErrorMessage,
} from "../src/index.js";

const fixtures = resolve(__dirname, "../../../fixtures");
const cases = JSON.parse(readFileSync(resolve(fixtures, "commitments/commitments.json"), "utf8")).cases;

describe("commitment", () => {
  it("matches every shared fixture", () => {
    for (const c of cases) {
      expect(assetIdFromSymbol(c.symbol)).toBe(c.assetId);
      expect(
        computeCommitment({
          chainId: c.chainId,
          callBook: c.callBook,
          channelId: BigInt(c.channelId),
          assetId: c.assetId,
          probUpBps: c.probUpBps,
          salt: c.salt,
        }),
      ).toBe(c.commitment);
    }
  });

  it("changes when any field changes", () => {
    const c = cases[0];
    const base = { chainId: c.chainId, callBook: c.callBook, channelId: BigInt(c.channelId), assetId: c.assetId, probUpBps: c.probUpBps, salt: c.salt };
    const h = computeCommitment(base);
    expect(computeCommitment({ ...base, chainId: c.chainId + 1 })).not.toBe(h);
    expect(computeCommitment({ ...base, channelId: base.channelId + 1n })).not.toBe(h);
    expect(computeCommitment({ ...base, probUpBps: c.probUpBps === 100 ? 101 : c.probUpBps - 1 })).not.toBe(h);
    expect(computeCommitment({ ...base, salt: randomSalt() })).not.toBe(h);
  });

  it("produces 32-byte random salts", () => {
    const a = randomSalt();
    expect(a).toMatch(/^0x[0-9a-f]{64}$/);
    expect(randomSalt()).not.toBe(a);
  });
});

describe("plaintext", () => {
  it("round-trips canonical JSON from the fixtures", () => {
    for (const c of cases) {
      const decoded = decodePlaintext(c.plaintext);
      expect(decoded.channelId.toString()).toBe(c.channelId);
      expect(encodePlaintext(decoded)).toBe(c.plaintext);
    }
  });

  it("uses sorted keys and no whitespace", () => {
    const text = encodePlaintext({ v: 1, channelId: 12n, assetId: `0x${"ab".repeat(32)}`, probUpBps: 7200, salt: `0x${"cd".repeat(32)}` });
    expect(text).toBe(`{"assetId":"0x${"ab".repeat(32)}","channelId":"12","probUpBps":7200,"salt":"0x${"cd".repeat(32)}","v":1}`);
  });

  it("rejects malformed input", () => {
    const good = JSON.parse(cases[0].plaintext);
    expect(() => decodePlaintext("not json")).toThrow();
    expect(() => decodePlaintext(JSON.stringify({ ...good, v: 2 }))).toThrow();
    expect(() => decodePlaintext(JSON.stringify({ ...good, extra: 1 }))).toThrow();
    expect(() => decodePlaintext(JSON.stringify({ ...good, channelId: 12 }))).toThrow();
    expect(() => decodePlaintext(JSON.stringify({ ...good, channelId: "012" }))).toThrow();
    expect(() => decodePlaintext(JSON.stringify({ ...good, channelId: "18446744073709551616" }))).toThrow();
    expect(() => decodePlaintext(JSON.stringify({ ...good, probUpBps: 9901 }))).toThrow();
    expect(() => decodePlaintext(JSON.stringify({ ...good, salt: "0x12" }))).toThrow();
  });
});

describe("units and messages", () => {
  it("formats and parses USDG amounts", () => {
    expect(formatUnitsFixed(25_000_000n, 6)).toBe("25.00");
    expect(formatUnitsFixed(1_234_567_891n, 6)).toBe("1,234.56");
    expect(parseUnitsStrict("25", 6)).toBe(25_000_000n);
    expect(parseUnitsStrict("0.5", 6)).toBe(500_000n);
    expect(() => parseUnitsStrict("1.0000001", 6)).toThrow();
    expect(() => parseUnitsStrict("-1", 6)).toThrow();
  });

  it("fills message placeholders", () => {
    expect(contractErrorMessage("PriceAboveMax", { price: "30.00" })).toBe("The price changed to 30.00 USDG. Review and try again.");
    expect(contractErrorMessage("Unknown")).toBe("The transaction was rejected by the contract.");
  });
});
