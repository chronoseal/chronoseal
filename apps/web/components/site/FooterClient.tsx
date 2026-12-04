"use client";
import { Hash } from "@chronoseal/ui";
import { explorer } from "@/lib/env";
import { useConfig } from "@/lib/queries";

/** The live contract addresses, from the API's config. */
export function ContractAddresses() {
  const { data } = useConfig();
  if (!data) return null;
  const rows = [
    ["CallBook", data.contracts.callBook],
    ["SubscriptionEscrow", data.contracts.escrow],
    ["ChronosealConfig", data.contracts.config],
  ] as const;
  return (
    <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-3">
      {rows.map(([name, addr]) => (
        <div key={name}>
          <dt className="text-[12.5px] text-night-ink-2">{name}</dt>
          <dd>
            <Hash value={addr} href={explorer.address(addr)} label={`${name} address`} className="text-night-ink [&_button]:text-night-ink-2 [&_a]:text-night-ink-2" />
          </dd>
        </div>
      ))}
    </dl>
  );
}
