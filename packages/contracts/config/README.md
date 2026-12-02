# Asset configuration

`assets.4663.json` lists the assets registered in `ChronosealConfig` at deployment.

Each entry:

```json
{
  "symbol": "ETH/USD",
  "feed": "0x…",
  "token": "0x…",
  "class": "CRYPTO",
  "maxStartLag": 7200
}
```

| Field | Rule |
|---|---|
| `symbol` | Canonical symbol. `assetId = keccak256(bytes(symbol))`. Stock Tokens use the `tokenSymbol` from the Robinhood Stock Token API. |
| `feed` | Chainlink price feed proxy on Robinhood Chain, from the Chainlink addresses page with the network set to Robinhood Chain. |
| `token` | Asset token address (WETH or the Stock Token). Informational; never transferred. |
| `class` | `CRYPTO` or `STOCK`. |
| `maxStartLag` | Seconds. Crypto: 2 × the feed's heartbeat. Stock Tokens: 345600 (4 days). |

Never guess an address. Every entry is checked onchain before deployment: the feed's `description()` must match the
symbol, `decimals()` must be non-zero and `latestRoundData()` must be recent; a Stock Token's `symbol()` must match.
