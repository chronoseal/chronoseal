import type { CorporateAction } from "./types";

const NAMES: Record<string, string> = {
  FORWARD_SPLIT: "Stock split",
  REVERSE_SPLIT: "Reverse split",
  CASH_DIVIDEND: "Cash dividend",
  STOCK_DIVIDEND: "Stock dividend",
  SPIN_OFF: "Spin-off",
  CASH_MERGER: "Cash merger",
  STOCK_MERGER: "Stock merger",
  STOCK_AND_CASH_MERGER: "Merger",
  REDEMPTION: "Redemption",
  NAME_CHANGE: "Name change",
  WORTHLESS_REMOVAL: "Removal",
  RIGHTS_DISTRIBUTION: "Rights distribution",
  UNIT_SPLIT: "Unit split",
};

const str = (v: unknown) => (typeof v === "string" && /^[0-9.]+$/.test(v) ? v : null);

/** One line per action, e.g. "Stock split 1 → 4 on 2026-06-15" or "Cash dividend $0.25 a share on 2026-07-01". */
export function describeAction(a: CorporateAction): string {
  const name = NAMES[a.type] ?? a.type.replace(/_/g, " ").toLowerCase();
  const d = Object.values(a.details)[0] as Record<string, unknown> | undefined;
  let what = "";
  if ((a.type === "FORWARD_SPLIT" || a.type === "REVERSE_SPLIT") && d && str(d.oldRate) && str(d.newRate)) what = ` ${str(d.oldRate)} → ${str(d.newRate)}`;
  else if (a.type === "CASH_DIVIDEND" && d && str(d.rate)) what = ` $${str(d.rate)} a share`;
  else if (a.type === "STOCK_DIVIDEND" && d && str(d.rate)) what = ` ${str(d.rate)} shares a share`;
  const pending = a.status === "IN_PROGRESS" ? " (in progress)" : "";
  return `${name}${what} on ${a.processDate}${pending}`;
}
