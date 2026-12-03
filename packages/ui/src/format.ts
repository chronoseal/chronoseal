import { formatUnitsFixed } from "@chronoseal/core";

/** Scores are shown as points above a coin flip, two decimals, always signed (e.g. +17.16). */
export function formatScore(points: number | null | undefined): string {
  if (points === null || points === undefined || Number.isNaN(points)) return "—";
  const s = Math.abs(points).toFixed(2);
  if (s === "0.00") return "0.00";
  return points > 0 ? `+${s}` : `−${s}`;
}

/** Contract score units (bps², e.g. 17_160_000) to the displayed points (+17.16). */
export function formatScoreUnits(units: bigint | number | string | null | undefined): string {
  return units === null || units === undefined ? "—" : formatScore(Number(units) / 1e6);
}

/** Contract score units (bps²) to points (as stored by the API in meanScore). */
export const scorePoints = (score: bigint | number | string) => Number(score) / 1e6;

export function formatBrier(brier: number | null | undefined): string {
  return brier === null || brier === undefined ? "—" : brier.toFixed(4);
}

export function formatPercent(p: number | null | undefined, digits = 0): string {
  return p === null || p === undefined ? "—" : `${(p * 100).toFixed(digits)}%`;
}

/** 0x3f2a…9c1e */
export function shortHash(h: string, head = 4, tail = 4): string {
  if (!h.startsWith("0x") || h.length <= 2 + head + tail + 1) return h;
  return `${h.slice(0, 2 + head)}…${h.slice(-tail)}`;
}

/** Thousands separators and a fixed number of decimals; never rounds up. */
export function formatAmount(raw: bigint | string, decimals: number, display = 2): string {
  return formatUnitsFixed(BigInt(raw), decimals, display);
}

export function formatHorizon(seconds: number): string {
  return seconds >= 604800 && seconds % 86400 === 0 ? `${seconds / 86400}d` : `${seconds / 3600}h`;
}

export function formatPeriod(seconds: number): string {
  return `${seconds / 86400}d`;
}

/** 02:41:09 under a day, "3d 04h" above. */
export function formatCountdown(ms: number): string {
  if (ms <= 0) return "00:00:00";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = (n: number) => n.toString().padStart(2, "0");
  return d > 0 ? `${d}d ${p(h)}h` : `${p(h)}:${p(m)}:${p(sec)}`;
}

export function formatInt(n: number | bigint | string): string {
  return BigInt(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** UTC timestamp, e.g. "2026-12-03 09:11 UTC". */
export function formatUtc(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** A Chainlink answer at its feed's decimals: two places from 1 upwards, six below. Unknown decimals show the raw integer. */
export function formatPrice(answer: string | null | undefined, decimals: number | null | undefined): string {
  if (answer === null || answer === undefined) return "—";
  if (decimals === null || decimals === undefined) return formatInt(answer);
  const raw = BigInt(answer);
  const one = 10n ** BigInt(decimals);
  return formatUnitsFixed(raw, decimals, raw >= one ? 2 : 6);
}
