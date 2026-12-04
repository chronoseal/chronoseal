# Asset configuration

`assets.4663.json` lists the assets registered in `ChronosealConfig` at deployment.

Each entry:

```json
{
  "symbol": "ETH/USD",
  "feed": "0x…",
  "contract": "0x…",
  "class": "CRYPTO",
  "maxStartLag": 7200
}
```

| Field | Rule |
|---|---|
| `symbol` | Canonical symbol. `assetId = keccak256(bytes(symbol))`. Stock Tokens use the `tokenSymbol` from the Robinhood Stock Token API. |
| `feed` | Chainlink price feed proxy on Robinhood Chain, from the Chainlink addresses page with the network set to Robinhood Chain. |
| `contract` | Asset token address (WETH or the Stock Token). Informational; never transferred. |
| `class` | `CRYPTO` or `STOCK`. |
| `maxStartLag` | Seconds. Crypto: 2 × the feed's heartbeat. Stock Tokens: 345600 (4 days). |

Never guess an address. Every entry is checked onchain before deployment: the feed's `description()` must name the
same asset, `decimals()` must be non-zero and `latestRoundData()` must be recent; a Stock Token's `symbol()` must equal
the entry's symbol. Robinhood's Stock Token feeds describe themselves as `RHNVDA / USD` or `Robinhood NVDA / USD`; both
name NVDA. Run the checks with:

```sh
node scripts/check-assets.mjs            # public RPC
node scripts/check-assets.mjs <rpc-url>  # or your own endpoint
```

It exits non-zero if any entry fails.
