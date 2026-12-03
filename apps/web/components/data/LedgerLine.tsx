"use client";
import { formatInt } from "@chronoseal/ui";
import { useStats } from "@/lib/queries";

/** One mono row of protocol totals with hairlines between. Zeros are shown as zeros. */
export function LedgerLine() {
  const { data, isError } = useStats();
  const v = (x: string | number | undefined) => (data ? String(x) : "—");
  const items = [
    ["Calls committed", v(data && formatInt(data.calls))],
    ["Calls scored", v(data && formatInt(data.callsResolved))],
    ["Paid to sellers", data ? `${data.usdgPaidToSellers.formatted} USDG` : "—"],
    ["Refunded to buyers", data ? `${data.usdgRefunded.formatted} USDG` : "—"],
    ["Block", data?.meta.indexedBlock ?? "—"],
  ];
  return (
    <div className="border-y border-rule-strong">
      <dl className="flex flex-wrap">
        {items.map(([k, val], i) => (
          <div key={k} className={`flex items-baseline gap-2 py-3 pr-5 ${i > 0 ? "md:border-l md:border-rule md:pl-5" : ""} max-md:w-1/2`}>
            <dt className="t-label text-ink-2">{k}</dt>
            <dd className="t-data">{val}</dd>
          </div>
        ))}
      </dl>
      {isError ? <p className="pb-2 t-data-s text-ink-3">Totals unavailable right now.</p> : null}
    </div>
  );
}
