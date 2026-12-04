import { cn } from "./cn";
import { formatAmount } from "./format";

/** 100% bar: seller (signal), protocol fee (violet), refund to the buyer (dawn), with gaps between. */
export function SettlementBreakdown({ seller, fee, refund, decimals, className, symbol = "USDG" }: { seller: bigint; fee: bigint; refund: bigint; decimals: number; className?: string; symbol?: string }) {
  const total = seller + fee + refund;
  const pct = (v: bigint) => (total === 0n ? 0 : Number((v * 10_000n) / total) / 100);
  const parts = [
    { key: "seller", label: "Seller", value: seller, cls: "bg-signal" },
    { key: "fee", label: "Protocol fee", value: fee, cls: "bg-chart-4" },
    { key: "refund", label: "Refund to buyer", value: refund, cls: "bg-dawn" },
  ];
  return (
    <figure className={cn("flex flex-col gap-3", className)}>
      <div className="flex h-3 w-full gap-[3px]" role="img" aria-label={parts.map((p) => `${p.label} ${pct(p.value)}%`).join(", ")}>
        {parts.map((p) => (p.value > 0n ? <div key={p.key} className={cn("rounded-pill", p.cls)} style={{ width: `${pct(p.value)}%` }} /> : null))}
      </div>
      <figcaption className="grid grid-cols-3 gap-4">
        {parts.map((p) => (
          <div key={p.key} className="flex flex-col">
            <span className="flex items-center gap-2 t-label text-ink-2">
              <span aria-hidden className={cn("h-2 w-2 rounded-pill", p.cls)} />
              {p.label}
            </span>
            <span className="t-data">
              {formatAmount(p.value, decimals)} <span className="text-ink-3">{symbol}</span>
            </span>
            <span className="t-data-s text-ink-3">{pct(p.value).toFixed(1)}%</span>
          </div>
        ))}
      </figcaption>
    </figure>
  );
}
