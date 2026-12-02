import { BASELINE_BRIER, VERDICT_MIN_RESOLVED, verdict, type Verdict } from "@chronoseal/core";

/** Minimal call facts the record needs. Scores are in contract units (bps squared). */
export interface RecordCall {
  status: "COMMITTED" | "RESOLVED" | "VOID" | "UNREVEALED";
  probUpBps: number | null;
  outcomeUp: boolean | null;
  score: bigint | null;
}

export interface CalibrationBin {
  bin: number;
  n: number;
  meanP: number;
  freqUp: number;
}

export interface ChannelRecordStats {
  callsTotal: number;
  callsResolved: number;
  callsVoid: number;
  callsUnrevealed: number;
  callsPending: number;
  /** Mean Brier of resolved calls, as a decimal (0..1). */
  meanBrier: number | null;
  /** Mean score of scored calls (resolved and unrevealed), in points: contract units / 1e6. */
  meanScore: number | null;
  scoreCiLow: number | null;
  scoreCiHigh: number | null;
  hitRate: number | null;
  calibration: CalibrationBin[];
  verdict: Verdict;
}

export const BOOTSTRAP_RESAMPLES = 2000;

/** Small deterministic PRNG (mulberry32) so confidence intervals are reproducible by anyone. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seed for a channel's bootstrap: channel id and resolved count, as published on the scoring page. */
export function bootstrapSeed(channelId: bigint, resolved: number): number {
  return Number((channelId * 1_000_003n + BigInt(resolved)) % 4294967296n);
}

/** 95% percentile bootstrap interval of the mean. */
export function bootstrapMeanCi(values: number[], seed: number, resamples = BOOTSTRAP_RESAMPLES): [number, number] {
  const n = values.length;
  const rand = mulberry32(seed);
  const means = new Float64Array(resamples);
  for (let r = 0; r < resamples; r++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += values[Math.floor(rand() * n)]!;
    means[r] = sum / n;
  }
  means.sort();
  const lo = means[Math.floor(0.025 * (resamples - 1))]!;
  const hi = means[Math.ceil(0.975 * (resamples - 1))]!;
  return [lo, hi];
}

export function computeRecord(channelId: bigint, rows: RecordCall[]): ChannelRecordStats {
  const resolved = rows.filter((r) => r.status === "RESOLVED" && r.probUpBps !== null && r.outcomeUp !== null && r.score !== null);
  const unrevealed = rows.filter((r) => r.status === "UNREVEALED");
  const scored = [...resolved, ...unrevealed].map((r) => Number(r.score ?? 0n) / 1e6);

  const meanBrier = resolved.length
    ? resolved.reduce((acc, r) => acc + (Number(BASELINE_BRIER) - Number(r.score)) / 1e8, 0) / resolved.length
    : null;
  const meanScore = scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null;

  let ci: [number, number] | null = null;
  if (resolved.length >= VERDICT_MIN_RESOLVED && scored.length > 0) ci = bootstrapMeanCi(scored, bootstrapSeed(channelId, resolved.length));

  const directional = resolved.filter((r) => r.probUpBps !== 5000);
  const hits = directional.filter((r) => r.probUpBps! > 5000 === r.outcomeUp).length;

  const bins: CalibrationBin[] = [];
  for (let b = 0; b < 10; b++) {
    const inBin = resolved.filter((r) => Math.min(9, Math.floor(r.probUpBps! / 1000)) === b);
    if (!inBin.length) continue;
    bins.push({
      bin: b,
      n: inBin.length,
      meanP: inBin.reduce((a, r) => a + r.probUpBps!, 0) / inBin.length / 10_000,
      freqUp: inBin.filter((r) => r.outcomeUp).length / inBin.length,
    });
  }

  return {
    callsTotal: rows.length,
    callsResolved: resolved.length,
    callsVoid: rows.filter((r) => r.status === "VOID").length,
    callsUnrevealed: unrevealed.length,
    callsPending: rows.filter((r) => r.status === "COMMITTED").length,
    meanBrier,
    meanScore,
    scoreCiLow: ci ? ci[0] : null,
    scoreCiHigh: ci ? ci[1] : null,
    hitRate: directional.length ? hits / directional.length : null,
    calibration: bins,
    verdict: verdict(resolved.length, ci ? ci[0] : null, ci ? ci[1] : null),
  };
}
