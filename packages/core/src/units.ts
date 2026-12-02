export interface Amount {
  raw: string;
  decimals: number;
  formatted: string;
  symbol: string;
}

/** Formats a token amount with a fixed number of display decimals, rounding toward zero. */
export function formatUnitsFixed(raw: bigint, decimals: number, displayDecimals = 2): string {
  if (!Number.isInteger(decimals) || decimals < 0) throw new Error("decimals must be a non-negative integer");
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  let fraction = (abs % base).toString().padStart(decimals, "0");
  fraction = displayDecimals === 0 ? "" : fraction.slice(0, displayDecimals).padEnd(displayDecimals, "0");
  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${wholeStr}${fraction ? `.${fraction}` : ""}`;
}

/** Parses a decimal string such as "25" or "25.5" into base units. Rejects excess precision. */
export function parseUnitsStrict(value: string, decimals: number): bigint {
  const match = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/.exec(value.trim());
  if (!match) throw new Error(`invalid amount: ${value}`);
  const whole = match[1] ?? "0";
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) throw new Error(`amount has more than ${decimals} decimals`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
}

export function toAmount(raw: bigint, decimals: number, symbol: string): Amount {
  return { raw: raw.toString(), decimals, formatted: formatUnitsFixed(raw, decimals, 2).replace(/,/g, ""), symbol };
}
