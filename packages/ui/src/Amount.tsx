import { cn } from "./cn";
import { formatAmount } from "./format";

/** Tabular amount with the symbol after it, e.g. 25.00 USDG. Takes base units and decimals. */
export function Amount({ raw, decimals, symbol = "USDG", display = 2, className }: { raw: bigint | string; decimals: number; symbol?: string; display?: number; className?: string }) {
  return (
    <span className={cn("t-data whitespace-nowrap", className)}>
      {formatAmount(raw, decimals, display)}
      {symbol ? <span className="text-ink-3"> {symbol}</span> : null}
    </span>
  );
}
