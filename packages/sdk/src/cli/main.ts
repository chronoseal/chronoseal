import { parseArgs } from "node:util";
import { Chronoseal } from "../client.js";
import { ChronosealError } from "../errors.js";
import { deliveryPublicKey, generateDeliverySecret } from "../keys.js";
import type { HorizonLabel, PeriodLabel } from "../seller.js";

export const USAGE = `chronoseal <command> [options]

Keys
  keys init                                   create a delivery secret and print its public key

Seller
  channel create --name <text> --symbols ETH/USD,BTC/USD --horizon 4h --period 7d
                 --price <usdg> --full-pay-brier <0.15-0.245> [--description <text>]
                 [--methodology <text>] [--max-calls-per-day <n>] [--max-subscribers <n>]
  channel list | show <id> | status <id> | price <id> <usdg> | pause <id> | resume <id> | retire <id>
  call <channelId> <symbol> <probUp>          commit one call and deliver it to subscribers
  redeliver <callId>                          deliver a call again to subscribers missing it
  resolve <callId>                            resolve your own call from the local journal

Buyer
  subscribe <channelId> [--max-price <usdg>]
  subscriptions [--state ACTIVE|CLOSED|ACCUMULATING|SETTLED]
  inbox [--sub <id>] [--follow]
  settle <subId>

Anyone
  verify --call <id> | --channel <id>         check results against the chain (no key needed)

Options
  --json                                      print JSON

Environment
  CHRONOSEAL_API_URL, CHRONOSEAL_RPC_URL, CHRONOSEAL_PRIVATE_KEY, CHRONOSEAL_DELIVERY_SECRET, CHRONOSEAL_DRAND_URLS`;

export interface Io {
  out(line: string): void;
  err(line: string): void;
  env: NodeJS.ProcessEnv;
  /** Builds the client; tests inject one. */
  client?: () => Promise<Chronoseal>;
}

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x instanceof Date ? x.toISOString() : x), 2);

function big(v: string | undefined, what: string): bigint {
  if (!v || !/^\d+$/.test(v)) throw new ChronosealError("INVALID_INPUT", `${what} must be a whole number.`);
  return BigInt(v);
}

/** Runs one CLI command and returns the process exit code. */
export async function run(argv: string[], io: Io): Promise<number> {
  const { values: o, positionals: pos } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      name: { type: "string" },
      description: { type: "string" },
      methodology: { type: "string" },
      symbols: { type: "string" },
      horizon: { type: "string" },
      period: { type: "string" },
      price: { type: "string" },
      "full-pay-brier": { type: "string" },
      "max-calls-per-day": { type: "string" },
      "max-subscribers": { type: "string" },
      "max-price": { type: "string" },
      sub: { type: "string" },
      state: { type: "string" },
      follow: { type: "boolean", default: false },
      call: { type: "string" },
      channel: { type: "string" },
    },
  });
  const print = (human: string, data: unknown) => io.out(o.json ? json(data) : human);
  const client = () => (io.client ? io.client() : Chronoseal.fromEnv({}, io.env));
  const [cmd, sub, a1, a2] = pos;

  if (o.help || !cmd) {
    io.out(USAGE);
    return cmd ? 0 : 1;
  }

  try {
    switch (cmd) {
      case "keys": {
        if (sub !== "init") break;
        const secret = await generateDeliverySecret();
        const pub = await deliveryPublicKey(secret);
        print(
          `Delivery secret (keep private; set as CHRONOSEAL_DELIVERY_SECRET):\n${secret}\n\nPublic key (sent onchain when you subscribe):\n${pub}`,
          { deliverySecret: secret, publicKey: pub },
        );
        return 0;
      }
      case "channel": {
        const cs = await client();
        if (sub === "create") {
          for (const k of ["name", "symbols", "horizon", "period", "price", "full-pay-brier"] as const) {
            if (!o[k]) throw new ChronosealError("INVALID_INPUT", `--${k} is required.`);
          }
          const r = await cs.seller.createChannel({
            name: o.name!,
            description: o.description,
            methodology: o.methodology,
            symbols: o.symbols!.split(",").map((s) => s.trim()).filter(Boolean),
            horizon: o.horizon as HorizonLabel,
            period: o.period as PeriodLabel,
            priceUsdg: o.price!,
            fullPayBrier: Number(o["full-pay-brier"]),
            maxCallsPerDay: o["max-calls-per-day"] ? Number(o["max-calls-per-day"]) : undefined,
            maxSubscribers: o["max-subscribers"] ? Number(o["max-subscribers"]) : undefined,
          });
          print(`Created channel ${r.channelId} (tx ${r.txHash})`, r);
          return 0;
        }
        if (sub === "list") {
          if (cs.address) {
            const r = await cs.api.request<{ data: { channelId: string; name: string | null; price: { formatted: string }; activeSubscribers: number; record: { verdict: string } }[] }>("GET", "/me/channels", { auth: true });
            print(r.data.map((c) => `${c.channelId}\t${c.name ?? "(no name)"}\t${c.price.formatted} USDG\t${c.activeSubscribers} subscribers\t${c.record.verdict}`).join("\n") || "No channels yet.", r.data);
          } else {
            const r = await cs.read.channels({ limit: 50 });
            print(r.data.map((c) => `${c.channelId}\t${c.name ?? "(no name)"}\t${c.price.formatted} USDG\t${c.record.verdict}`).join("\n") || "No channels.", r.data);
          }
          return 0;
        }
        const id = big(a1, "Channel id");
        if (sub === "show") {
          const c = await cs.read.channel(id);
          print(
            [
              `Channel ${c.channelId}: ${c.name ?? "(no name)"}`,
              `Seller ${c.seller}`,
              `Assets ${c.assets.map((x) => x.symbol ?? x.assetId).join(", ")}`,
              `Horizon ${c.horizonSeconds / 3600}h, period ${c.periodSeconds / 86400}d, price ${c.price.formatted} USDG, full pay at Brier ${c.fullPayBrier}`,
              `Record: ${c.record.verdict}, ${c.record.callsResolved} resolved, mean score ${c.record.meanScore ?? "-"}`,
              `${c.accepting && !c.retired ? "Accepting" : "Not accepting"} subscribers (${c.activeSubscribers}/${c.maxSubscribers})`,
            ].join("\n"),
            c,
          );
          return 0;
        }
        if (sub === "status") {
          const s = await cs.seller.deliveryStatus(id);
          print(s.map((x) => `sub ${x.subId}\t${x.delivered}/${x.expected} delivered\t${x.missingCallIds.length ? `missing ${x.missingCallIds.join(",")}` : "complete"}`).join("\n") || "No open subscriptions.", s);
          return 0;
        }
        if (sub === "price") {
          if (!a2) throw new ChronosealError("INVALID_INPUT", "Give the new price in USDG.");
          const h = await cs.seller.setPrice(id, a2);
          print(`Price set (tx ${h}). It applies to new subscriptions.`, { txHash: h });
          return 0;
        }
        if (sub === "pause" || sub === "resume") {
          const h = await cs.seller.setAccepting(id, sub === "resume");
          print(`${sub === "resume" ? "Accepting" : "Not accepting"} new subscribers (tx ${h})`, { txHash: h });
          return 0;
        }
        if (sub === "retire") {
          const h = await cs.seller.retire(id);
          print(`Channel retired (tx ${h}). Existing subscriptions run to the end of their period.`, { txHash: h });
          return 0;
        }
        break;
      }
      case "call": {
        const cs = await client();
        if (!a1 && !sub) break;
        const r = await cs.seller.commitCall({ channelId: big(sub, "Channel id"), symbol: a1 ?? "", probUp: Number(a2) });
        const d = r.delivery;
        print(
          `Committed call ${r.callId} (tx ${r.txHash}); opens ${r.opensAt.toISOString()}\nDelivered to ${d.stored + d.alreadyDelivered}/${d.subscribers} subscribers` +
            (d.failed.length ? `\nNot delivered: ${d.failed.map((f) => `${f.subId} (${f.status})`).join(", ")}. Run \`chronoseal redeliver ${r.callId}\`.` : ""),
          r,
        );
        return d.complete ? 0 : 3;
      }
      case "redeliver": {
        const cs = await client();
        const d = await cs.seller.redeliver({ callId: big(sub, "Call id") });
        print(`Delivered ${d.stored} more; ${d.failed.length} still failing.`, d);
        return d.complete ? 0 : 3;
      }
      case "resolve": {
        const cs = await client();
        const h = await cs.seller.resolveOwn({ callId: big(sub, "Call id") });
        print(`Resolved (tx ${h})`, { txHash: h });
        return 0;
      }
      case "subscribe": {
        const cs = await client();
        const r = await cs.buyer.subscribe({ channelId: big(sub, "Channel id"), maxPriceUsdg: o["max-price"] });
        print(`Subscribed: subscription ${r.subId} (tx ${r.txHash})`, r);
        return 0;
      }
      case "subscriptions": {
        const cs = await client();
        const r = await cs.buyer.subscriptions(o.state as never);
        print(r.map((s) => `${s.subId}\tchannel ${s.channelId}\t${s.state}\t${s.deliveriesReceived} calls\tprojected q ${s.projected.q.toFixed(3)}`).join("\n") || "No subscriptions.", r);
        return 0;
      }
      case "inbox": {
        const cs = await client();
        const subId = o.sub ? big(o.sub, "Subscription id") : undefined;
        const line = (c: Awaited<ReturnType<typeof cs.buyer.calls>>[number]) =>
          o.json ? json(c) : `${c.committedAt.toISOString()}\tcall ${c.callId}\t${c.symbol}\tP(up) ${c.probUp.toFixed(2)}\topens ${c.opensAt.toISOString()}\t${c.verified ? "verified" : "NOT VERIFIED"}`;
        for (const c of await cs.buyer.calls({ subId, onError: (e, row) => io.err(`call ${row.callId}: ${e.message}`) })) io.out(line(c));
        if (!o.follow) return 0;
        await new Promise<void>((resolve) => {
          const stop = cs.buyer.stream((c) => io.out(line(c)), { subId, onError: (e) => io.err(String((e as Error).message ?? e)) });
          process.once("SIGINT", () => {
            stop();
            resolve();
          });
        });
        return 0;
      }
      case "settle": {
        const cs = await client();
        const h = await cs.buyer.settle(big(sub, "Subscription id"));
        print(`Settled (tx ${h})`, { txHash: h });
        return 0;
      }
      case "verify": {
        const cs = await client();
        if (o.call) {
          const r = await cs.verify.call(big(o.call, "Call id"));
          print([`Call ${r.callId}: ${r.status} — ${r.ok ? "OK" : "FAILED"}`, ...r.checks.map((c) => `  ${c.ok ? "✓" : "✗"} ${c.name}${c.ok ? "" : ` (${c.detail ?? ""})`}`)].join("\n"), r);
          return r.ok ? 0 : 2;
        }
        if (o.channel) {
          const r = await cs.verify.channel(big(o.channel, "Channel id"));
          print(
            [
              `Channel ${r.channelId}: ${r.ok && !r.apiMismatches.length ? "OK" : "PROBLEMS FOUND"}`,
              `  ${r.calls} calls, ${r.scored} scored, mean score ${r.meanScore ?? "-"}`,
              ...r.failed.map((f) => `  ✗ call ${f.callId}: ${f.checks.filter((c) => !c.ok).map((c) => c.name).join("; ")}`),
              ...r.apiMismatches.map((m) => `  ✗ API record differs: ${m}`),
            ].join("\n"),
            r,
          );
          return r.ok && !r.apiMismatches.length ? 0 : 2;
        }
        break;
      }
    }
    io.err(`Unknown command. Run \`chronoseal --help\`.`);
    return 1;
  } catch (e) {
    if (e instanceof ChronosealError) {
      io.err(o.json ? json({ error: { code: e.code, message: e.message, details: e.details } }) : `Error (${e.code}): ${e.message}`);
      return 2;
    }
    throw e;
  }
}
