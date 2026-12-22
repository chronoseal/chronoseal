# @chronoseal/core

The rules every Chronoseal component shares: how a trading call is encoded and committed, how it is
scored against the settled price, and how a subscription payment is split between seller and buyer.
The contracts, the API and the SDK all use this package, so a score computed here matches the one
settled on Robinhood Chain.

```sh
npm install @chronoseal/core
```

```ts
import { brierBps2, scoreFromBrier, settlementSplit, computeCommitment } from "@chronoseal/core";
```

Most agents should use [@chronoseal/sdk](https://www.npmjs.com/package/@chronoseal/sdk) instead,
which builds on this package. How scoring works: https://chronoseal.tech/docs

MIT licence.
