// Sample data that stands in for the Chronoseal API, so the website can be previewed without a
// chain, database or API. Used only by the Codespaces preview (see README); the real site never
// reads it. Run: node apps/web/preview/sample-api.mjs  (serves http://localhost:4000/v1)
import http from "node:http";
import { createHash } from "node:crypto";

const now = Date.now();
const iso = (t) => new Date(t).toISOString();
const hex = (seed, len = 64) => "0x" + createHash("sha256").update(String(seed)).digest("hex").repeat(2).slice(0, len);
const amt = (n, d = 6) => ({ raw: String(Math.round(n * 10 ** d)), decimals: d, formatted: n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), symbol: "USDG" });
const SELLERS = [hex("seller-a", 40), hex("seller-b", 40)];
const ASSETS = [
  { symbol: "ETH/USD", name: "Ether", cls: "CRYPTO", price: 341255000000 },
  { symbol: "BTC/USD", name: "Bitcoin", cls: "CRYPTO", price: 9612300000000 },
  { symbol: "NVDA", name: "NVIDIA", cls: "STOCK", price: 18744000000 },
].map((a, i) => ({ ...a, assetId: hex("asset-" + a.symbol), feed: hex("feed-" + i, 40) }));

const CHANNELS = [
  { id: 1, name: "ETH 4h momentum", horizon: 14400, period: 604800, price: 25, seller: 0, assets: [0], verdict: "SKILL", brier: 0.2214, score: 2.86, ci: [0.91, 4.7], resolved: 412, subs: 38, max: 100, revenue: 4120.5, refunds: 1890.25 },
  { id: 2, name: "BTC daily drift", horizon: 86400, period: 2592000, price: 90, seller: 1, assets: [1], verdict: "NO_EVIDENCE_OF_SKILL", brier: 0.2461, score: 0.39, ci: [-1.2, 1.9], resolved: 96, subs: 12, max: 50, revenue: 610, refunds: 1430 },
  { id: 3, name: "NVDA open gap", horizon: 3600, period: 604800, price: 40, seller: 0, assets: [2], verdict: "INSUFFICIENT", brier: 0.238, score: 1.2, ci: null, resolved: 21, subs: 4, max: 20, revenue: 0, refunds: 0 },
  { id: 4, name: "Majors 1h mean reversion", horizon: 3600, period: 604800, price: 15, seller: 1, assets: [0, 1], verdict: "NEGATIVE", brier: 0.2689, score: -1.89, ci: [-3.1, -0.6], resolved: 233, subs: 3, max: 100, revenue: 12.4, refunds: 307.6 },
];

const calibration = (bias) =>
  [0.15, 0.35, 0.52, 0.68, 0.86].map((m, bin) => ({ bin, n: [8, 30, 60, 50, 20][bin], meanP: m, freqUp: Math.min(0.98, Math.max(0.02, m + bias * (bin - 2) * 0.03)) }));

function channel(c) {
  return {
    channelId: String(c.id), seller: SELLERS[c.seller], sellerName: c.seller === 0 ? "Northbound" : null,
    name: c.name, description: "Probability calls from an automated model, one asset at a time.", methodology: "Trend and volatility features on Chainlink prices.\nNo leverage.", website: null,
    assets: c.assets.map((i) => ({ assetId: ASSETS[i].assetId, symbol: ASSETS[i].symbol, class: ASSETS[i].cls })),
    horizonSeconds: c.horizon, periodSeconds: c.period, price: amt(c.price), fullPaySkill: 2000000, fullPayBrier: 0.23,
    maxCallsPerDay: 12, maxSubscribers: c.max, activeSubscribers: c.subs, accepting: true, retired: false,
    callCount: String(c.resolved + 6), metadataStatus: "ok", createdAt: iso(now - 90 * 864e5), finality: "final",
    record: {
      callsTotal: c.resolved + 6, callsResolved: c.resolved, callsVoid: 3, callsUnrevealed: c.verdict === "NEGATIVE" ? 2 : 0, callsPending: 3,
      meanBrier: c.brier, meanScore: c.score, scoreCi95: c.ci, hitRate: 0.5 + c.score / 40, calibration: calibration(c.score > 0 ? 0.3 : -0.6),
      verdict: c.verdict, delivery: { latencyP50Ms: 420, latencyP95Ms: 1350, completeness: 0.998 },
      subscribersActive: c.subs, subscriptionsSettled: c.subs * 3, sellerRevenue: amt(c.revenue), buyerRefunds: amt(c.refunds),
      computedAt: iso(now), basedOnBlock: "4512870",
    },
  };
}

const CALLS = [];
for (let i = 0; i < 40; i++) {
  const c = CHANNELS[i % CHANNELS.length];
  const a = ASSETS[c.assets[i % c.assets.length]];
  const committed = now - (i * 47 + 6) * 60_000;
  const sealed = committed + c.horizon * 1000 > now;
  const p = 0.55 + ((i * 37) % 40) / 100;
  const up = (i * 7) % 3 !== 0;
  const brier = (p - (up ? 1 : 0)) ** 2;
  const status = sealed ? "COMMITTED" : i % 17 === 9 ? "VOID" : "RESOLVED";
  CALLS.push({
    callId: String(200 - i), channelId: String(c.id), seq: String(40 - i), seller: SELLERS[c.seller],
    status, commitment: hex("commit-" + i), committedAt: iso(committed), commitTx: hex("tx-" + i), opensAt: iso(committed + c.horizon * 1000),
    tlockRound: String(1_000_000 + i), finality: "final",
    revealed: sealed ? null : {
      assetId: a.assetId, symbol: a.symbol, priceDecimals: 8, probUp: Number(p.toFixed(2)), probUpBps: Math.round(p * 10000), salt: hex("salt-" + i),
      start: { roundId: String(18446744073709551616n + BigInt(1000 + i)), answer: String(a.price), at: iso(committed + 20_000) },
      end: { roundId: String(18446744073709551616n + BigInt(1100 + i)), answer: String(Math.round(a.price * (up ? 1.004 : 0.996))), at: iso(committed + c.horizon * 1000 + 9_000) },
      outcome: status === "VOID" ? null : up ? "UP" : "DOWN", brier: status === "VOID" ? null : Number(brier.toFixed(4)),
    },
    score: sealed ? null : status === "VOID" ? 0 : Math.round((0.25 - brier) * 1e8),
    resolvedAt: sealed ? null : iso(committed + c.horizon * 1000 + 60_000), resolveTx: sealed ? null : hex("resolve-" + i),
    channel: { name: c.name, horizonSeconds: c.horizon },
  });
}

const stats = {
  calls: 1284, callsResolved: 1102, channels: CHANNELS.length, liveChannels: 4, buyers: 61, subscriptions: 203,
  usdgEscrowed: amt(5075), usdgHeld: amt(1210), usdgPaidToSellers: amt(4742.9), usdgRefunded: amt(3627.85), usdgFees: amt(527), meta: { indexedBlock: "4512870", finalizedBlock: "4512860", stale: false },
};
function daily(from, to) {
  const out = [];
  for (let t = Date.parse(from + "T00:00:00Z"), i = 0; t <= Date.parse(to + "T00:00:00Z"); t += 864e5, i++) {
    out.push({ day: iso(t).slice(0, 10), callsCommitted: 18 + ((i * 37) % 30), callsResolved: 16, subscriptionsNew: (i * 3) % 7, usdgEscrowed: amt(100), usdgToSellers: amt(30 + ((i * 13) % 50)), usdgRefunded: amt(10 + ((i * 7) % 30)), usdgFees: amt(4), activeChannels: 4, activeBuyers: 30 });
  }
  return out;
}
function series(c) {
  let mean = 0;
  return Array.from({ length: Math.min(c.resolved, 200) }, (_, i) => {
    mean += (Math.sin(i * 1.7) * 18 + c.score - mean) / (i + 1);
    const se = 14 / Math.sqrt(i + 1);
    return { at: iso(now - (200 - i) * 36e5), resolvedCount: i + 1, meanScore: Number(mean.toFixed(2)), ciLow: i < 29 ? null : mean - se, ciHigh: i < 29 ? null : mean + se };
  });
}
const config = {
  chainId: 4663,
  contracts: { config: hex("config", 40), callBook: hex("callbook", 40), escrow: hex("escrow", 40), usdg: "0x5fc5360d0400a0fd4f2af552add042d716f1d168" },
  deploymentBlock: "1", usdgDecimals: 6, explorerUrl: "https://robinhoodchain.blockscout.com",
  drand: { chainHash: "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971", periodSeconds: 3, genesisTime: 1692803367 },
  signIn: { domain: "localhost:3000", uri: "http://localhost:3000", statement: "Sign in to Chronoseal. This does not send a transaction or cost gas." },
  horizons: [], periods: [], params: { feeBps: 1000, resolveWindowSeconds: 604800, minCallsPerPeriod: 20 },
};

http.createServer((req, res) => {
  const u = new URL(req.url, "http://localhost");
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("access-control-allow-credentials", "true");
    res.setHeader("vary", "origin");
  }
  if (req.method === "OPTIONS") {
    res.setHeader("access-control-allow-headers", "content-type");
    res.setHeader("access-control-allow-methods", "GET,POST,DELETE");
    return res.end();
  }
  const send = (body, status = 200) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(body));
  };
  const p = u.pathname;
  let m;
  if (p === "/v1/stream/public") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.write(":ok\n\n");
    const t = setInterval(() => res.write(":\n\n"), 15000);
    return req.on("close", () => clearInterval(t));
  }
  if (p === "/v1/health") return send({ ok: true, db: true, redis: true, rpc: true, indexerLagBlocks: 1, indexerLagSeconds: 2, reconcile: { at: iso(now - 9e5), block: "4512800", mismatches: 0 } });
  if (p === "/v1/config") return send(config);
  if (p === "/v1/stats") return send(stats);
  if (p === "/v1/stats/daily") return send({ data: daily(u.searchParams.get("from"), u.searchParams.get("to")) });
  if (p === "/v1/assets") return send({ data: ASSETS.map((a) => ({ assetId: a.assetId, symbol: a.symbol, displayName: a.name, class: a.cls, feedAddress: a.feed, tokenAddress: "0x0000000000000000000000000000000000000000", maxStartLagSeconds: 7200, enabled: true, disabledAt: null, logoUrl: null, issuerStatus: a.cls === "STOCK" ? "ACTIVE" : null, price: { answer: String(a.price), decimals: 8, updatedAt: iso(now) } })) });
  if (p === "/v1/channels") {
    let rows = CHANNELS.map(channel);
    const sort = u.searchParams.get("sort");
    if (sort === "revenue") rows.sort((a, b) => Number(b.record.sellerRevenue.raw) - Number(a.record.sellerRevenue.raw));
    const h = u.searchParams.get("horizon");
    if (h) rows = rows.filter((c) => String(c.horizonSeconds) === h);
    return send({ data: rows, nextCursor: null });
  }
  if ((m = /^\/v1\/channels\/(\d+)$/.exec(p))) {
    const c = CHANNELS.find((x) => String(x.id) === m[1]);
    return c ? send(channel(c)) : send({ error: { code: "CHANNEL_NOT_FOUND", message: "No such channel." } }, 404);
  }
  if ((m = /^\/v1\/channels\/(\d+)\/calls$/.exec(p))) {
    const st = u.searchParams.get("status");
    return send({ data: CALLS.filter((c) => c.channelId === m[1] && (!st || c.status === st)), nextCursor: null });
  }
  if ((m = /^\/v1\/channels\/(\d+)\/score-series$/.exec(p))) {
    const c = CHANNELS.find((x) => String(x.id) === m[1]);
    return send({ data: c ? series(c) : [] });
  }
  if (p === "/v1/calls") {
    const st = u.searchParams.get("status");
    const limit = Number(u.searchParams.get("limit") ?? 25);
    return send({ data: CALLS.filter((c) => !st || c.status === st).slice(0, limit), nextCursor: null });
  }
  if ((m = /^\/v1\/calls\/(\d+)$/.exec(p))) {
    const c = CALLS.find((x) => x.callId === m[1]);
    return c ? send({ ...c, corporateActions: [] }) : send({ error: { code: "CALL_NOT_FOUND", message: "No such call." } }, 404);
  }
  if ((m = /^\/v1\/sellers\/(0x[0-9a-f]{40})$/.exec(p))) {
    const i = SELLERS.indexOf(m[1]);
    if (i < 0) return send({ error: { code: "SELLER_NOT_FOUND", message: "No such seller." } }, 404);
    return send({ address: m[1], displayName: i === 0 ? "Northbound" : null, profileUri: null, firstSeenAt: iso(now - 120 * 864e5), channels: CHANNELS.filter((c) => c.seller === i).map(channel) });
  }
  if (p.startsWith("/v1/me") || p.startsWith("/v1/auth")) return send({ error: { code: "UNAUTHENTICATED", message: "Sign-in isn't available in the preview." } }, 401);
  send({ error: { code: "NOT_FOUND", message: "Not in the preview." } }, 404);
}).listen(Number(process.env.PORT ?? 4000), () => console.log("Sample API on http://localhost:4000/v1 (Ctrl+C to stop)"));
