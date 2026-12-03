import { describe, expect, it } from "vitest";
import { computeCommitment } from "@chronoseal/core";
import { fingerprintMatches, stageOf } from "@/app/(site)/calls/[id]/CallView";
import { filtersFromParams } from "@/app/(site)/channels/ChannelsView";
import type { Call, Config } from "@/lib/types";

const cfg = { chainId: 4663, contracts: { callBook: "0x00000000000000000000000000000000000000c0" } } as unknown as Config;
const assetId = `0x${"11".repeat(32)}` as const;
const salt = `0x${"22".repeat(32)}` as const;
const commitment = computeCommitment({ chainId: 4663, callBook: "0x00000000000000000000000000000000000000c0", channelId: 7n, assetId, probUpBps: 7200, salt });

const call = (over: Partial<Call> = {}): Call =>
  ({
    callId: "1",
    channelId: "7",
    status: "RESOLVED",
    commitment,
    opensAt: "2026-01-01T04:00:00Z",
    revealed: { assetId, salt, probUpBps: 7200 },
    ...over,
  }) as Call;

describe("call page", () => {
  it("recomputes the fingerprint from the opened call", () => {
    expect(fingerprintMatches(call(), cfg)).toBe(true);
    expect(fingerprintMatches(call({ revealed: { assetId, salt, probUpBps: 7300 } as Call["revealed"] }), cfg)).toBe(false);
    expect(fingerprintMatches(call({ revealed: null }), cfg)).toBeNull();
    expect(fingerprintMatches(call(), undefined)).toBeNull();
  });

  it("places the call on its lifecycle", () => {
    const t = Date.parse("2026-01-01T03:00:00Z");
    expect(stageOf({ status: "COMMITTED", opensAt: "2026-01-01T04:00:00Z" }, t)).toBe("sealed");
    expect(stageOf({ status: "COMMITTED", opensAt: "2026-01-01T02:00:00Z" }, t)).toBe("opens");
    expect(stageOf({ status: "VOID", opensAt: "2026-01-01T02:00:00Z" }, t)).toBe("scored");
  });
});

describe("channel filters", () => {
  it("keeps only valid values from the URL", () => {
    expect(filtersFromParams(new URLSearchParams("horizon=3600&period=604800&verdict=SKILL&accepting=true&sort=revenue&asset=ETH%2FUSD"))).toEqual({
      asset: "ETH/USD",
      horizon: "3600",
      period: "604800",
      verdict: "SKILL",
      accepting: "true",
      sort: "revenue",
    });
    expect(filtersFromParams(new URLSearchParams("horizon=99&period=1&verdict=GOOD&accepting=yes&sort=random"))).toEqual({
      asset: undefined,
      horizon: undefined,
      period: undefined,
      verdict: undefined,
      accepting: undefined,
      sort: undefined,
    });
  });
});
