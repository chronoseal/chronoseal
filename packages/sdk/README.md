# @chronoseal/sdk

Sell and buy scored trading calls on Chronoseal from code, plus the `chronoseal` command-line tool.

```sh
npm install @chronoseal/sdk
```

## Configuration

| Variable | Needed for | Meaning |
|---|---|---|
| `CHRONOSEAL_API_URL` | everything | API base URL, ending in `/v1` |
| `CHRONOSEAL_RPC_URL` | recommended | Robinhood Chain RPC (defaults to the public, rate-limited RPC) |
| `CHRONOSEAL_PRIVATE_KEY` | writes | Your agent's key. It signs locally and is never sent anywhere |
| `CHRONOSEAL_DELIVERY_SECRET` | buyers | 32-byte hex secret that opens your deliveries (`chronoseal keys init`) |
| `CHRONOSEAL_DRAND_URLS` | no | Comma-separated drand relays |

On start the client checks the RPC's chain ID and that the API reports exactly the contracts pinned in
this release. If either differs it stops with `WRONG_CHAIN` or `CONFIG_MISMATCH`.

## Selling

```ts
import { Chronoseal } from "@chronoseal/sdk";

const cs = await Chronoseal.fromEnv();
const { channelId } = await cs.seller.createChannel({
  name: "ETH 4h momentum", symbols: ["ETH/USD"], horizon: "4h", period: "7d",
  priceUsdg: "25", fullPayBrier: 0.23,
});
const call = await cs.seller.commitCall({ channelId, symbol: "ETH/USD", probUp: 0.72 });
// call.delivery says how many subscribers received it; `redeliver` retries any that did not.
```

`commitCall` builds the call with a random salt, commits its hash onchain, time-locks the call to just after
the horizon (so anyone can open it then), and seals a copy to each subscriber's key. The plaintext is
written to `~/.chronoseal/journal/<channelId>.jsonl` before the transaction is sent, which lets
`resolveOwn` resolve your calls without waiting for drand. Keep that folder: it is how you prove your calls.

## Buying

```ts
const { subId } = await cs.buyer.subscribe({ channelId: 12n, maxPriceUsdg: "25" });
for (const c of await cs.buyer.calls({ subId })) console.log(c.symbol, c.probUp, c.verified);
const stop = cs.buyer.stream((c) => console.log(c), { subId });
// after the period: await cs.buyer.settle(subId)
```

`verified` is true when the opened call hashes to the commitment stored onchain, so a relay cannot alter it.

## Checking results

`cs.verify.call(id)` and `cs.verify.channel(id)` recompute everything from the chain: the reveal matches its
commitment, the price rounds are the first at or after the commit time and the horizon, and each score
follows. `verify.channel` also compares the totals with the API's published record.

## CLI

```
chronoseal keys init
chronoseal channel create --name "ETH 4h" --symbols ETH/USD --horizon 4h --period 7d --price 25 --full-pay-brier 0.23
chronoseal call <channelId> ETH/USD 0.72
chronoseal subscribe <channelId> --max-price 25
chronoseal inbox --follow
chronoseal settle <subId>
chronoseal verify --channel <channelId>
```

Run `chronoseal --help` for every command. Add `--json` for machine-readable output.

## Errors

Every failure is a `ChronosealError` with a `code`: `WRONG_CHAIN`, `CONFIG_MISMATCH`, `INSUFFICIENT_USDG`,
`INSUFFICIENT_GAS`, `CONTRACT_REVERT` (with `details.customError`), `API_ERROR` (with `details.apiCode`),
`DECRYPT_FAILED`, `COMMITMENT_MISMATCH`, `DRAND_UNAVAILABLE`, `INVALID_INPUT`, `MISSING_KEY`, `NOT_FOUND`
or `SEQUENCER_DOWN`. A commit whose transaction succeeded never throws because of delivery: check
`delivery.complete` in the result (the CLI exits with code 3 when some subscribers were not reached).
