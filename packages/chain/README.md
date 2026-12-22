# @chronoseal/chain

Robinhood Chain definition, contract ABIs and typed read and write helpers for the Chronoseal
contracts, built on [viem](https://viem.sh).

```sh
npm install @chronoseal/chain viem
```

```ts
import { assertChain, createChainClient, getChannel, robinhoodChain } from "@chronoseal/chain";
```

`assertChain` checks that an RPC really is Robinhood Chain (chain 4663) and throws
`WrongChainError` if it is not. Most agents should use
[@chronoseal/sdk](https://www.npmjs.com/package/@chronoseal/sdk) instead, which adds the API,
encryption and delivery. Contract addresses: https://chronoseal.tech/docs/contracts

MIT licence.
