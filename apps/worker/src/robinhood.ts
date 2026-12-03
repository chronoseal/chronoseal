import { z } from "zod";
import { safeRequest } from "@chronoseal/outbound";

/** Robinhood's read-only Stock Token endpoints (cached by Robinhood for up to an hour). */
export const RH_API = "https://api.robinhood.com/rhj";

const Deployment = z.object({ contractAddress: z.string(), chainId: z.number().int() });

const RhAsset = z.object({
  id: z.string(),
  tokenSymbol: z.string(),
  tokenName: z.string().optional().default(""),
  deployments: z.array(Deployment).default([]),
  currentMultiplier: z.string().optional(),
  pendingMultiplier: z.string().optional(),
  pendingMultiplierEffectiveTime: z.string().optional(),
  logoUrl: z.string().optional(),
  status: z.string().optional(),
});
export type RhAsset = z.infer<typeof RhAsset>;

const RhCorporateAction = z.object({
  id: z.string(),
  type: z.string(),
  status: z.string(),
  processDate: z.object({ year: z.number().int(), month: z.number().int(), day: z.number().int() }).nullish(),
  tokenSymbol: z.string(),
  deployments: z.array(Deployment).default([]),
  details: z.record(z.string(), z.unknown()).default({}),
});
export type RhCorporateAction = z.infer<typeof RhCorporateAction>;

export type JsonFetcher = (url: string) => Promise<unknown>;

/** https, public addresses only, 10 s, 4 MB. */
export const fetchJson: JsonFetcher = async (url) => {
  const r = await safeRequest(url, { timeoutMs: 10_000, maxBytes: 4 * 1024 * 1024, headers: { accept: "application/json" } });
  if (r.status !== 200) throw new Error(`HTTP ${r.status} from ${new URL(url).pathname}`);
  return JSON.parse(r.body.toString("utf8"));
};

/** Parses each row on its own, so one malformed row doesn't hide the rest. */
function parseRows<T>(rows: unknown, schema: z.ZodType<T>): { rows: T[]; skipped: number } {
  if (!Array.isArray(rows)) throw new Error("unexpected response shape");
  const out: T[] = [];
  let skipped = 0;
  for (const row of rows) {
    const p = schema.safeParse(row);
    if (p.success) out.push(p.data);
    else skipped++;
  }
  return { rows: out, skipped };
}

export async function fetchRhAssets(fetch: JsonFetcher = fetchJson): Promise<{ rows: RhAsset[]; skipped: number }> {
  const body = (await fetch(`${RH_API}/assets`)) as { assets?: unknown };
  return parseRows(body?.assets, RhAsset);
}

export async function fetchRhCorporateActions(fetch: JsonFetcher = fetchJson): Promise<{ rows: RhCorporateAction[]; skipped: number }> {
  const body = (await fetch(`${RH_API}/corporate-actions`)) as { corpActions?: unknown; corporateActions?: unknown };
  return parseRows(body?.corpActions ?? body?.corporateActions, RhCorporateAction);
}

/** "CORPORATE_ACTION_TYPE_FORWARD_SPLIT" → "FORWARD_SPLIT"; "ASSET_STATUS_ACTIVE" → "ACTIVE". */
export function shortEnum(v: string | undefined, prefix: string): string | null {
  if (!v) return null;
  return v.startsWith(prefix) ? v.slice(prefix.length) : v;
}
