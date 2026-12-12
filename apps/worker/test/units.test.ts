import { describe, expect, it } from "vitest";
import { toHex } from "viem";
import { HttpCachingChain, HttpChainClient, timelockEncrypt } from "tlock-js";
import { Buffer } from "node:buffer";
import { loadConfig } from "../src/config.js";
import { QUICKNET_PUBLIC_KEY, TlockDecryptor, parseTlockRound, roundAtOrAfter, roundTimeOf } from "../src/decrypt.js";
import { bootstrapMeanCi, computeRecord, mulberry32, type RecordCall } from "../src/stats/records.js";

const QUICKNET = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971";

describe("drand round arithmetic", () => {
  it("round r is published at genesis + (r - 1) * 3", () => {
    expect(roundTimeOf(1)).toBe(1692803367);
    expect(roundAtOrAfter(1692803367)).toBe(1);
    expect(roundAtOrAfter(1692803368)).toBe(2);
    expect(roundAtOrAfter(1692803370)).toBe(2);
    for (const t of [1800000000, 1800000001, 1800000002]) {
      const r = roundAtOrAfter(t);
      expect(roundTimeOf(r)).toBeGreaterThanOrEqual(t);
      expect(roundTimeOf(r - 1)).toBeLessThan(t);
    }
  });

  it("reads the round from raw and armored age stanzas", () => {
    const raw = `age-encryption.org/v1\n-> tlock 12345 ${QUICKNET}\nbody`;
    expect(parseTlockRound(toHex(raw))).toBe(12345n);
    const armored = `-----BEGIN AGE ENCRYPTED FILE-----\n${Buffer.from(raw, "latin1").toString("base64")}\n-----END AGE ENCRYPTED FILE-----\n`;
    expect(parseTlockRound(toHex(armored))).toBe(12345n);
    expect(parseTlockRound(toHex("nothing"))).toBeUndefined();
  });
});

describe("records", () => {
  const call = (p: number, up: boolean): RecordCall => {
    const o = up ? 10000 : 0;
    return { status: "RESOLVED", probUpBps: p, outcomeUp: up, score: BigInt(25_000_000 - (p - o) ** 2) };
  };

  it("bootstrap is deterministic for a seed", () => {
    const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(bootstrapMeanCi(v, 42)).toEqual(bootstrapMeanCi(v, 42));
    expect(bootstrapMeanCi(v, 42)).not.toEqual(bootstrapMeanCi(v, 43));
    const r = mulberry32(1);
    expect(r()).toBeGreaterThanOrEqual(0);
  });

  it("finds skill in a consistently right channel and none in a coin flip", () => {
    const skilled = Array.from({ length: 60 }, (_, i) => call(7000, i % 5 !== 0));
    const s = computeRecord(1n, skilled);
    expect(s.verdict).toBe("SKILL");
    expect(s.scoreCiLow!).toBeGreaterThan(0);
    expect(s.hitRate).toBeCloseTo(0.8, 5);
    expect(s.calibration).toEqual([{ bin: 7, n: 60, meanP: 0.7, freqUp: 0.8 }]);

    const noisy = Array.from({ length: 60 }, (_, i) => call(9000, i % 2 === 0));
    expect(computeRecord(2n, noisy).verdict).toBe("NEGATIVE");

    const few = Array.from({ length: 29 }, () => call(7000, true));
    expect(computeRecord(3n, few).verdict).toBe("INSUFFICIENT");
  });

  it("counts every status and keeps unrevealed calls in the mean score", () => {
    const rows: RecordCall[] = [call(6000, true), { status: "UNREVEALED", probUpBps: null, outcomeUp: null, score: -75_000_000n }, { status: "VOID", probUpBps: 6000, outcomeUp: null, score: 0n }, { status: "COMMITTED", probUpBps: null, outcomeUp: null, score: null }];
    const s = computeRecord(4n, rows);
    expect([s.callsTotal, s.callsResolved, s.callsUnrevealed, s.callsVoid, s.callsPending]).toEqual([4, 1, 1, 1, 1]);
    expect(s.meanScore).toBeCloseTo((9 - 75) / 2, 6);
    expect(s.meanBrier).toBeCloseTo(0.16, 6);
  });
});

describe("configuration", () => {
  it("lists every problem", () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
    const c = loadConfig({ DATABASE_URL: "postgres://x", RPC_HTTP_URL_PRIMARY: "https://rpc.example" });
    expect(c.CHAIN_ID).toBe(4663);
    expect(c.INDEXER_MAX_RANGE).toBe(2000);
    expect(() => loadConfig({ DATABASE_URL: "x", RPC_HTTP_URL_PRIMARY: "https://rpc.example", KEEPER_PRIVATE_KEY: "0x12" })).toThrow(/KEEPER_PRIVATE_KEY/);
  });

  it("treats empty values as not set", () => {
    const c = loadConfig({ DATABASE_URL: "postgres://x", RPC_HTTP_URL_PRIMARY: "https://rpc.example", RPC_HTTP_URL_SECONDARY: "", KEEPER_PRIVATE_KEY: "", SENTRY_DSN: "", WEBHOOK_SECRET_KEK: "", LOG_LEVEL: "" });
    expect(c.RPC_HTTP_URL_SECONDARY).toBeUndefined();
    expect(c.KEEPER_PRIVATE_KEY).toBeUndefined();
    expect(c.SENTRY_DSN).toBeUndefined();
    expect(c.LOG_LEVEL).toBe("info");
  });
});

// Needs network access to drand. CI sets NETWORK_TESTS=1.
describe.skipIf(!process.env.NETWORK_TESTS)("drand quicknet", () => {
  it("decrypts a time-locked call once its round has been published", async () => {
    const opts = { disableBeaconVerification: false, noCache: false, chainVerificationParams: { chainHash: QUICKNET, publicKey: QUICKNET_PUBLIC_KEY } };
    const client = new HttpChainClient(new HttpCachingChain(`https://api.drand.sh/${QUICKNET}`, opts), opts);
    const past = roundAtOrAfter(Math.floor(Date.now() / 1000) - 60);
    const ct = await timelockEncrypt(past, Buffer.from('{"v":1}'), client);
    expect(parseTlockRound(toHex(ct))).toBe(BigInt(past));
    const dec = new TlockDecryptor(["https://api.drand.sh"], QUICKNET);
    expect(await dec.decrypt(toHex(ct))).toBe('{"v":1}');
    const future = await timelockEncrypt(roundAtOrAfter(Math.floor(Date.now() / 1000) + 3600), Buffer.from("x"), client);
    expect(await dec.decrypt(toHex(future))).toBeUndefined();
  });
});
