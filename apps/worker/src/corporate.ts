import type { Logger } from "pino";
import { corporateActions, type Database } from "@chronoseal/db";
import { fetchRhCorporateActions, shortEnum, type JsonFetcher } from "./robinhood.js";

export interface CorporateActionResult {
  stored: number;
  skipped: number;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Keeps Robinhood's Stock Token corporate actions for this chain. They don't change any score:
 * Chainlink's Robinhood feeds price the token including its multiplier, and pause during splits.
 * They are stored so call pages can say when a split or dividend fell inside a call's horizon.
 */
export class CorporateActionSync {
  constructor(
    private readonly db: Database,
    private readonly chainId: number,
    private readonly fetchRh?: JsonFetcher,
    private readonly log?: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async tick(): Promise<CorporateActionResult> {
    const { rows, skipped } = await fetchRhCorporateActions(this.fetchRh);
    const r: CorporateActionResult = { stored: 0, skipped };
    const fetchedAt = this.now();
    for (const a of rows) {
      const onChain = a.deployments.length === 0 || a.deployments.some((d) => d.chainId === this.chainId);
      // An action without a scheduled date can't be placed against any call yet; it is picked up once dated.
      if (!onChain || !a.processDate) {
        r.skipped++;
        continue;
      }
      const values = {
        id: a.id.toLowerCase(),
        tokenSymbol: a.tokenSymbol,
        type: shortEnum(a.type, "CORPORATE_ACTION_TYPE_") ?? "UNSPECIFIED",
        status: shortEnum(a.status, "CORPORATE_ACTION_STATUS_") ?? "UNSPECIFIED",
        processDate: `${a.processDate.year}-${pad(a.processDate.month)}-${pad(a.processDate.day)}`,
        details: a.details,
        fetchedAt,
      };
      await this.db
        .insert(corporateActions)
        .values(values)
        .onConflictDoUpdate({
          target: corporateActions.id,
          set: { status: values.status, processDate: values.processDate, details: values.details, type: values.type, tokenSymbol: values.tokenSymbol, fetchedAt },
        });
      r.stored++;
    }
    if (skipped) this.log?.warn({ skipped }, "some corporate action rows didn't parse");
    return r;
  }
}
